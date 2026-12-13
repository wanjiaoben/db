# Nice Analytics Worker

This worker receives lightweight analytics events from `translation.nice.okinawa`,
stores them in Cloudflare D1, and serves dashboard summaries to `db.nice.okinawa`.

## Cloudflare Setup

1. Create a D1 database named `nice_analytics`.
2. Run `schema.sql` in the D1 console.
3. Deploy this worker as `nice-analytics`.
4. Bind the D1 database to the worker with binding name `DB`.
5. Add worker secrets named `DASHBOARD_KEY` and `RESEND_API_KEY`.
6. Add a custom domain or route:
   `analytics.nice.okinawa/*`

## Required Endpoints

- `POST https://analytics.nice.okinawa/events`
- `GET https://analytics.nice.okinawa/beacon.js`
- `POST https://analytics.nice.okinawa/collect`
- `GET https://analytics.nice.okinawa/summary?days=7`
- `GET https://analytics.nice.okinawa/visitors?days=7`
- `POST https://analytics.nice.okinawa/search-console/sync?days=7`
- `GET https://analytics.nice.okinawa/health`
- `POST https://analytics.nice.okinawa/alerts/test`
- `POST https://analytics.nice.okinawa/alerts/self-check`
- `GET https://analytics.nice.okinawa/daily-brief/sample?dry_run=1`
- `POST https://analytics.nice.okinawa/daily-brief/sample`

## Daily Boss Brief

The Daily Boss Brief reads the JST day window from midnight through generation
time and sends one system email to `aboutokinawa@gmail.com`. It runs from the
scheduled cron at 19:00 JST (`0 10 * * *` UTC), and the dashboard-key protected
manual endpoint can trigger the same send path. `GET` or `?dry_run=1` only
renders the report. The previous 08:30 summary cron is not configured. Review
tasks can be connected through the existing API by setting
`REVIEW_TASK_API_URL`; if any source is unavailable, that section shows `— / EI`
and the rest of the email continues.

HB-778 prepends today's income (JST midnight through generation time) to the
existing yesterday visitor/member sections. It reads BJT/KISO PayPal metadata
through the existing read-only KV wrapper and Progress PayPal/Stripe orders
through the existing read-only D1 binding. Only live, paid JPY orders count;
test orders and refunded orders do not. Refund counts use `refunded_at`, or
the refund record's `updated_at` when no dedicated refund timestamp exists.
The mail shows channel totals, site totals, and a separate refund count.
Missing sources are explicitly unavailable, never silently treated as zero.

HB-781 adds Plus via `PLUS_LIVE_PAYMENT_DB` (`plus-payment-live-v1`).
The existing `createReadOnlyD1` wrapper additionally restricts this binding to
exactly `PLUS_INCOME_SQL`, a SELECT over the seven approved payment tables.
Only captured orders count, refunds are excluded and counted separately, and
probe/sandbox orders are filtered. Existing identity data supplies PayPal login
emails for the monthly workbook only. The daily normalized output has no
identity fields. A source failure is visible in the daily brief and blocks the
monthly export; no Google Sheet, new credentials, cron or email service is used.

## Alert Channel Self-Check

The monthly alert-channel self-check records status only and does not send a
green email. System notification recipients are configured only through
`ALERT_RECIPIENTS`; production and preview currently use
`zhujiao@nice.okinawa`. The Daily Boss Brief keeps its separate recipient.

Customer-path alerts require four consecutive failures, including timeouts and
group failures, on the existing 15-minute schedule. Recovery and 24-hour repeat
rules are unchanged.

Admins can force a channel self-check with `POST /alerts/self-check?force=1`.

## Backup Freshness and Alert Ownership

Nice Dashboard treats the latest BJT manifest as fresh for 51 hours because the
BJT KV backup cron runs every other day. Daily D1 backups stay on the 27-hour
freshness window. Freshness is a rolling duration and does not reset at midnight
JST. A date change by itself must not turn a backup red or send a recovery email
later that morning.

The two alert layers have separate responsibilities:

- The Progress Worker owns environment-specific execution details. It sends an
  immediate `Progress Monitor` alert only when a production or preview backup
  run itself fails.
- Nice Dashboard owns the summary view. It reads the BJT manifest and the
  Progress production/preview restore pointers, validates their age and the
  Progress environment/database/object prefix, then sends one dashboard email
  only when the overall red/green state changes.

An immediate Progress execution failure and a later Dashboard stale state are
different stages, not duplicate notifications for the same check. Persistent
failure does not cause repeated Dashboard mail. When investigating a Progress
backup, use the environment-specific details introduced by db PR #3 as the
source of truth; use Nice Dashboard for the cross-system summary.

After a freshness-rule release, observe two complete JST midnight crossings
(48 hours). Expected behavior: no red or recovery email caused only by the date
change. Mail is expected only when a manifest is actually older than its
configured freshness window, has an invalid/future timestamp, crosses a
Progress environment boundary, or another monitored deployment/probe is red.

## Dashboard

Open `https://db.nice.okinawa/`, enter the same `DASHBOARD_KEY`, and save it.
The key is stored only in the browser localStorage.

`GET /visitors?days=7` serves the dashboard visitor card from production D1
`visitor_events`. It is an admin-only endpoint, keeps its legacy default when no
valid `days` is supplied, and accepts `days=1`, `days=7`, `days=30`, or
`days=180` for the dashboard range switcher. It returns all per-site aggregates
and visitor rows in one response. Sites with fewer than 20 events in the
selected window return raw records instead of charts or ratios.

Set the same `DASHBOARD_KEY` secret on both Workers:

```sh
openssl rand -base64 32
```

Then Wan sets the generated value with `wrangler secret put DASHBOARD_KEY` in
`analytics-worker` and `private-worker`, and stores it in the GitHub Actions
`production-worker` environment if future release preflight requires it.

## Search Terms

The dashboard can show Google and Bing search queries, clicks, impressions, CTR,
and average position after the search provider credentials are connected. It
syncs daily at 09:00 JST. Google syncs the latest 28 days and sends a Monday
09:00 JST summary to the configured `ALERT_RECIPIENTS` address. Bing syncs the
latest 7 days into the same `search_terms` table with `source='bing'`.

1. In Google Cloud, create a service account and download a JSON key.
2. In Google Search Console, add the service account email as a user for each
   property listed in `GSC_SITE_URLS`.
3. Set these Worker secrets:
   - `GSC_SERVICE_ACCOUNT_JSON`
   - `BING_API_KEY`
4. Keep `BING_SITE_URLS` to the Bing-connected sites that should be pulled.
5. Keep `ALERT_RECIPIENTS` set to exactly one system-notification mailbox.
6. Run `schema.sql` on the D1 database again to create `search_terms`.
7. Deploy the Worker. The cron sync runs daily, and the dashboard button can
   manually sync search terms.

`GSC_CLIENT_EMAIL` and `GSC_PRIVATE_KEY` are still accepted as a fallback for
older preview environments, but production should use the JSON secret above.

Bing Webmaster sync uses Microsoft's documented JSON/HTTP endpoint
`https://ssl.bing.com/webmaster/api.svc/json/GetQueryStats`, not SOAP or POX.
Microsoft documents SOAP and POX retirement on 2026-08-31; keep watching their
REST migration guidance and move again if JSON/HTTP is also superseded.

## GitHub Deployment Status

The dashboard reads GitHub Actions through `GITHUB_TOKEN` when present. Set a
read-only repo-status token as a Worker secret named `GITHUB_TOKEN`. When it is
absent, the four deployment status cells show `未配 token` and do not call the
GitHub API.

## Config Snapshot

The daily config snapshot runs from the analytics Worker and stores only
configuration shape plus secret or variable names. It never stores secret
values. If a secret or variable name itself contains sensitive business data,
the Worker stores a category and `name_hash` instead of the raw name.

Cloudflare reads require Worker secrets/vars:

- `CLOUDFLARE_CONFIG_READ_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
- optional `CLOUDFLARE_ZONE_ID` for route snapshots

GitHub reads reuse `GITHUB_TOKEN`; `CONFIG_SNAPSHOT_GITHUB_REPOS` may override
the default repo list. Missing or forbidden endpoints are recorded as
authorization gaps and do not block the rest of the snapshot.

## Events

`POST /events` is the B-0154 visitor beacon endpoint. It accepts only four
event types: `pageview`, `dwell`, `contact_click`, and `section_view`.

`GET /beacon.js` serves the central B-0155 beacon script with a short
`Cache-Control: public, max-age=3600` cache. Site installation stays one line:

```html
<script src="https://analytics.nice.okinawa/beacon.js" data-site="snorkel" defer></script>
```

The script always reads `site_id` from `data-site` and does not infer it from
`location.hostname`. UI language is read in this order:
`window.NICE_UI_LANG`, `window.SITE_UI_LANG`, then `<html lang>`.

The endpoint stores events in `visitor_events`, accepts only the production
Nice Okinawa host allowlist, silently discards `*.pages.dev` traffic with
`204`, rate-limits by `site_id + visitor_id`, and stores Cloudflare geo fields
from `request.cf` without storing IP addresses.

UTM persistence is deliberately narrow: only `utm_source`, `utm_medium`, and
`utm_campaign` are extracted from the landing URL query string. `landing_path`
stores only the path portion and never stores query strings.

Cross-site jumps such as `nice.okinawa` → `snorkel.nice.okinawa` are identified
only through `referrer_host`. Sessions are not merged across hostnames because
the visitor ID is stored in `localStorage`, which is origin-scoped.

The current tracking script records:

- `page_view`
- `page_leave`
- `section_view`
- `section_time`
- `click`

It does not store full IP addresses or personal form contents.
++ b/analytics-worker/README.md
# HB-779 月收入 Excel

`monthly-income.js` 复用 HB-778 的只读来源、测试单过滤、去重及退款规则。上月以 JST 自然月界定；Excel 每笔日元已付款订单一行，合计为公式，缺失字段标“未记录”，来源读取失败时停止月报。普通日报仍不带订单邮箱或 IP。

现有 Resend 支持附件与 cc。月报接在 `sendDailyBossBrief` 内，不新增 cron。Wan 于2026-12-11验收已送达的2026-11测试附件并回复“过”，本次将 `MONTHLY_INCOME_ENABLED=true`。测试收件人仅 Wan，无 cc；正式固定收件人为会计，cc 原日报地址。每月1日19:00 JST随既有日报触发，不补发历史月报。

月报使用现有 analytics `daily_brief_sent` 表的 `monthly-income:YYYY-MM` 键进行原子领取，并带 Resend 幂等键；已领取后任何不确定发送/回执均不自动重发，保留人工核对恢复。来源异常在领取前阻断，月报失败不改变日报状态。Excel 文本按 inline string 序列化，不能注入公式；文件超过20MiB拒绝发送。

工作簿外壳由 Artifact Tool 生成，Worker 内使用无依赖 STORE ZIP 写入动态行。总计及分类合计含公式，日期和金额保留数值类型。不得将真实附件或订单明细加入 Git。

HB-818：明细在站点前增加业务列，按已确认站点映射学习、旅游、二手车，未知站点保留“未分类”。购买内容只将已核实的旧 BJT 商品代号转为名称，既有商品快照名称和未知代号原样保留。付款平台仅在原记录明确时区分 Stripe（支付宝）和 Stripe（微信），缺失方式仍为 Stripe。表末按业务、付款平台分别用 SUMIFS 汇总，最后 SUM 总计；筛选范围只覆盖明细。只扩展只读投影中的付款方式字段，不修改付款库或付款程序，发送日期、收件人、cc 与幂等规则均保持原样。新样式已于2026-12-13经 Wan 测试信验收通过，批准纳入每月1日19:00 JST的正式月报（会计主送、Wan抄送）；首次按此新格式发送应为2027-01-01的2026-12月报。发布状态以 HB-818 报告回执为准。

