# db.nice.okinawa Progress

Goose-1231-BJT-PATH-ALERT：Nice Path Check 核对 Plus 小卖部四档商品名、日元价、首页新链接和旧入口跳转。206 项本地测试及四个线上只读检查通过，告警阈值不变，待批准发布。

HB-1086：晚报按日本时间昨日全天的付款统一收入与付成，今日截至 19 点另列。下单原口径、月报及收发设置不变。通过本地回放，未发样信。

HB-507：仅对齐 bjt home 巡检的现网价格写法及购买链接语言参数；测分价同时匹配“／次”，防止被1,900日元误满足。巡检阈值、定时、发信规则和其它路径不变。12项定向测试及真实首页正反向检查通过。

HB-350 db：BJT 首页巡检改为核对新版首页标题、三档价格、购买按钮链接及购买页 200，避免 HB-347 改版后旧标题契约造成 Daily 假红；BJT 备份 latest manifest 已确认 complete。

INFRA-0904-02 drafts Cloudflare/GitHub configuration snapshots into analytics Worker巡检, with safe name/value redaction, D1 diff storage, dashboard status, and missing-permission reporting.

AUTH-0903-01 adds Cloudflare Access JWT verification to db-private before falling back to Basic, with AUD/email env allowlist checks and beacon write-path regression tests.

BACKUP-0824-17 confirms the four simultaneous backup reds were a dashboard R2 read-side false alarm: all latest R2 backup objects were present, `readR2Json` now retries transient Cloudflare 10001 get errors, and fresh latest manifests clear same-day missing-history failure counters.

ORDERS-0824-08追加② adds explicit range/status labels to every dashboard module and gives the site total table its own remembered 1/7/30/180-day range tabs independent of the visitor overview.

ALERT-0824-16 fixes deployment dashboard alert semantics so no deployment runs render as gray no-data, in-progress runs alert only after 30 minutes, and only completed failures or timed-out deployments enter dashboard email candidates.

GSC-0824-10 updates Google Search Console properties to the confirmed mixed domain/URL-prefix form and teaches search term parsing to keep sc-domain rows attributed to the correct site before production backfill.

GATE-0824-13: 备份健康门禁的 stale/silent 测试改为显式注入时钟，固定在 13:00 JST 验证 silent；真实备份判定逻辑未放宽。PR #50 已合入 main。

BACKUP-0823-01 adds whole-job retry and two-consecutive-failure dashboard alert triggering to the nice_analytics D1 backup workflow; token validation now reaches D1 export but still needs D1 export permission beyond D1 Read.

UX-0823-03 fixes the orders dashboard counts and recent list to use paid, deduped, non-test order rows only while keeping attribution blank until upstream first-touch fields arrive.

BACKUP-0823-01 keeps fresh R2 latest manifests from being overridden by missing same-day daily history, preserving BJT/progress green status while leaving true nice_analytics token 9109 backup failures visible.

ALERT-0822-02 adds a dashboard "发测试告警" button wired to `/alerts/test`, makes GET `/alerts/test` return a friendly Dashboard-key hint, and forces manual test alert subjects to include `[TEST]`.

ALERT-0822-01 centralizes all system notification recipients into `ALERT_RECIPIENTS=aboutokinawa@gmail.com`, removes the old info@ recipient paths, and updates CLAUDE.md to WAN Constitution v1.17.

DB-0822-01 adds the draft Search Console dashboard integration: 28-day daily sync via service-account JSON, site/query/page D1 aggregation, Top20/CTR-opportunity/4-15 ranking views, Monday weekly summary email plumbing, and documents missing production secrets blocking live GSC/email validation.

M0731-34 aligns the db-private `/orders` dashboard auth path with proxied dashboard APIs so Basic-authenticated dashboard users can load monthly order exports without a browser-stored dashboard key.

M0731-28 ships the monthly order CSV export to production and adjusts the default month so month-start tax handoff opens the previous month while month-end verification stays on the current JST month.

UX-0823-02 reorders the db dashboard around mobile-first orders: sticky status strip, today/7/30 order counts, recent 10 orders, mobile-collapsed secondary panels, and additive `/orders` range/recent fields.

M0731-14 adds a draft natural-month order export flow for the order source dashboard: previous-month default, captured-only tax totals, excluded pending rows, and BOM CSV evidence exports.

M0731-05 adds a draft BJT Pro order source dashboard page backed by read-only `paypal_order_meta:*` KV rows through the db-private `/orders` endpoint.

M0729-11 adds the draft customer path checker for analytics Worker preview: path_check_* D1 tables, 15-minute scheduled checks with status + content/resource contracts, heartbeat rows, red-only Resend alert debounce, and monthly green self-check email suppression.

M0728-17r2 changes the visitor dashboard into a three-layer view: 12-site overview, per-site aggregates, and collapsed compact visitor rows with global 1/7/30/180-day ranges.

M0728-12 changes the visitor dashboard card to render one collapsed row per site_id plus visitor_id, with four mobile-first columns and detailed metrics moved into row expansion.

M0727-27 fixes beacon dwell delivery by switching unload sendBeacon payloads to text/plain JSON and allowing /events to parse text/plain JSON without changing origin, allowlist, or rate-limit checks.
M0727-31 adds a DASHBOARD_KEY-protected visitor dashboard endpoint/card for production visitor_events and closes the missing-token anonymous admin access path with 403 responses.

M0727-20 adds the draft central `/beacon.js` visitor beacon script, including explicit `data-site` site IDs, guarded once-per-session `section_view`, narrow UTM forwarding, and script size tests under 4KB.

T0719-01 changes BJT and Progress dashboard backup freshness from "today JST" to an inclusive rolling 27-hour window, adds 26h-green/28h-red alert counterexamples, and documents the 48-hour observation and alert ownership split.

M0718-19 splits Progress backup health into production/preview manifests, validates environment/database/object prefixes, and alerts independently when either is missing, crossed, or older than 27 hours.

## 2026-06-16 Content Inventory

- Script: `/Users/jiajia/Documents/GitHub/db/scripts/content_stats.py`
- Output: `/Users/jiajia/Documents/GitHub/db/data/content-stats.json`
- History: `/Users/jiajia/Documents/GitHub/db/data/content-stats-history.json`
- Schedule: `/Users/jiajia/Library/LaunchAgents/com.dashboard.content-stats.plist`, daily at 02:15 JST, log `/tmp/content-stats.log`. The LaunchAgent executes `/Users/jiajia/Documents/GitHub/db/scripts/content_stats_launchd.mjs` with Node because macOS launchd blocks `/usr/bin/python3` from reading files under `Documents/GitHub` on this machine.

### Data Sources

- BJT Pro Study: `/Users/jiajia/Documents/GitHub/bjt/pro/data/study_part12.js` and `/Users/jiajia/Documents/GitHub/bjt/pro/data/study_part3.js`; counts unique `num` entries in `STUDY_BANK_A` through `STUDY_BANK_I`. Current value: 889.
- BJT Pro Mogi: `/Users/jiajia/Documents/GitHub/bjt/pro/data/mogi_set*.js`; counts fixed `MOGI_SET_*` files as sets, not questions. Current value: 2.
- BJT Pro Active Members: Cloudflare KV namespace `fc382800625e42b7bbfe13830dd39e82`, keys `member:*`; reuses the existing admin API when `BJT_ADMIN_PASSWORD` or `BJT_ADMIN_TOKEN` is available, otherwise reads the same KV via `wrangler`. Active means `expire_date` is today or later in JST. Current value: 15.
- PATTO J1/J2/J3: `/Users/jiajia/Documents/GitHub/bjt/audio/voca/bank*.js`; counts unique `id` by `level`. `J1+` is included in J1 because the dashboard has only J1/J2/J3 columns. Current values: J1 119, J2 920, J3 429.
- PROGRESS EN/JP/CN: `/Users/jiajia/Documents/GitHub/progress/data/decks/gdp_top3.json`; counts entries with non-empty `en`, `jp`, and `cn` fields. Current values: EN 1000, JP 1000, CN 1000.

### Verification

- Ran `python3 scripts/content_stats.py --dry-run` successfully against real local repos and Cloudflare KV.
- Ran `python3 scripts/content_stats.py --no-push` to write `content-stats.json` and history.
- Temporarily inserted a 2026-06-15 history snapshot and reran the script to verify positive, negative, and zero `change` values, then restored real history and regenerated the final JSON.
M0807-69 db：新增 nice_analytics 生产 D1 每日备份 workflow，UTC 18:29 导出到 `progress-backup/d1/nice_analytics/production/`，manifest 记录时间、大小、sha256、表行数、failures 与 30 天游走+月留一份保留策略；上传后立即读回校验 sha256；dashboard 备份健康加入 nice_analytics manifest 校验。
BACKUP-0902-03 db：监控分别展示 Progress preview JSON/SQL 专用桶，按每日 17:18 UTC cadence 增加 36h warning / 48h critical freshness；新增只读 `PROGRESS_DB_BACKUP` binding，production 既有 JSON bucket/key/freshness 语义保持不变。
CFG-1029-02 db：承接 #78，告警与面板统一按规范化 hash 比较，原始快照保留；比较元数据以 comparison-v2 source 旁存同表，首次升级静默重建基线；部署记录独立显示；四个核心 Worker settings 只读采集 binding 形状且不存变量/secret 值；120项测试通过，按 Wan 2026-10-29 条件授权全绿后发车，回滚锚 worker-prod-daily-1028-02-20261028。CFG-1029-01-STATUS 在本车修复。
CFG-1029-01 db：10/29 配置快照仅四个 Worker modified_on 变化，均对应 DAILY-1028-02 / BKP-1028-02 preview 验证及发车/回滚 / BKP-1028-03；原始对账无未解释项，邮件改为可读差异，续修见 CFG-1029-02。
DAILY-1028-01 db：日报展开具体红项、JST 时间、唯一访客来源占比与外链 Top5，并隐藏无源 Review 占位；只读诊断发现 progress-preview-sql 最近备份 2026-10-26 03:18 JST 已超过 48h，首次本轮告警记录 2026-10-28 03:31 JST，客人路径当前 25/25；备份故障另车处理，本车停 Draft。
MON-1026-01 db：translation 首页巡检契约改用稳定短语「商务文件翻译」（不区分大小写），避免语言清单扩展导致正常 200 页面假红；停 Draft 待验收。
MON-0904-01 db：Draft 修复 Progress preview SQL 监控读桶为 `PROGRESS_DB_BACKUP_PREVIEW`，并将 db-private 浏览器面板鉴权改为 Cloudflare Access JWT，程序接口继续走 `x-dashboard-key`。
EXP-0904-01 db：Draft 新增配置文件驱动的到期提醒，30 天内面板黄灯、7 天内/已过期走现有 dashboard 告警线，首批覆盖 nice.okinawa 域名、GitHub PAT nice-dashboard、Cloudflare token db-config-read。
DAILY-0905-01 db：新增手动触发的 Daily Boss Brief 样例生成器与邮件入口，JST 当日窗口、来源分类、业务健康灯、全 registry SEO/GEO 行和 EI 降级均覆盖；未增加 20:00 cron。
DAILY-0905-01 db：新增手动触发的 Daily Boss Brief 样例生成器与邮件入口，JST 当日窗口、来源分类、业务健康灯、全 registry SEO/GEO 行和 EI 降级均覆盖；未增加 20:00 cron。

- HB-197 (2026-11-15): Preview JSON history validates the listed R2 object key rather than a field absent from raw exports. Regression reproduces false invalid before fix; 123/123 tests pass after. Deployment pending: current atomic release also deploys db-private, outside this task's single-monitor scope; no production change.

- HB-197 2026-11-15: Wan 10:54 3A批准增加tag注记Release-Target: analytics-only，只跳过db-private发布；原无注记双发布及全部原门保留。新增范围输出/未知/重复注记测试；尚未生产发布。
# HB-065 — Added allowlisted daily aggregate promotion-source click counts and a dashboard source block; no visitor, email, IP, session or order identifiers are stored.

## HB-420 · 2026-11-27 · 每日访客简报
Wan通过11/26匿名样信后，第二步仅替换Daily Boss Brief正文和标题：按站点列来源、每位匿名访客的页面/停留时长、联系点击，付款/咨询无可靠关联时明确说明。移除健康/营收/Review/SEO等杂项，独立告警与原20:00定时、收件人、幂等不变。128项测试、真实样信60访客/124浏览逐条一致、375px无横滑通过。发布仅nice-analytics；生产结果以任务报告为准。

- HB-428（2026-11-27）：按 Wan 已批准的周报样式改为每日滚动7天简报，19:00 JST发送；仅昨日首次标新，原每日幂等不变。140测试与发布门检查通过；待此候选走analytics-only发布，回退锚125a8d31-8269-4c89-b71b-55f181900577。

- HB-441（2026-11-28）：访客邮件建议加入人数及证据门槛，11-28三条噪音重算改为「今天没有值得动的」；144项测试及真实数据/产物回放通过。仅analytics-only发布，邮件其他内容与配置不变；免费练习跨站缺口另报最小修法，不在本车改采集。

- HB-503（2026-12-03）：样信v3只改排法，合并来源和直接打开前三页面，正文20行；原12-01实数64人、8站和2人点WhatsApp保留，旧日期搜索词不冒称昨天新词。7项针对性检查通过；候选未接入正式发送、未部署，待Wan审新样信。后续接入须保留HB-507基线2942f51。

- HB-503（2026-12-03 正式接入）：Wan 10:42 已确认精简样信9c01c3e「daily样信ok 了 先这样」，按交接箱换入19:00正式日报。保留2942f51/HB-507；排版不变，只接只读D1分页读取与既有发送入口；建议页随原daily_brief_sent.reason记为版本化JSON，旧历史按已核对11/25–12/02邮件接续，未知历史省略建议。不加表、不改客户数据/调度/收件人/幂等/配置/面板/db-private。21项邮件测试、45项路径/备份检查、发布门通过；真实12/02数据8站76人20行。仅analytics-only发布；回退worker-prod-HB-507-20261203-bjt-check。发布回执见 /Users/jiajia/repos/HB-503/REPORT.md。

HB-548 (2026-12-03): Update only activity homepage monitor expected text to 从冲绳出发，探索日本 after HB-538. Same configuration contains no other activity locale or ski targets; no new checks, alert settings or website edits.

- HB-567 — 同车增加 activity 韩泰两页大标题巡检，仅新增两个 pageCheck 配置，报警规则与频率不变。

- HB-727（2026-12-10）：昨日会员段落候选，仅显式 memberSample 样信启用；24 项专项测试通过，正式 19:00 邮件路径不变、无生产部署。全套 156/157；visitor-brief.test.mjs:55 的旧 weekly 断言在未修改 main 基线同样失败，留待独立修正。

- HB-742（2026-12-10）：沿用已验收HB-727，将会员段接入正式19:00日报，邮箱只保留首字符和@；26项专项通过，收件人与其他段落不变。发布目标仅nice-analytics；旧版本57c0e531-f251-48c6-b2ba-fce2353362e7。

- HB-769（2026-12-11）：统一告警线改发 zhujiao@nice.okinawa，客人路径巡检普通及超时/整组失败均连续4次才报；原15分钟cron、恢复与24h重发保持。19:00日报仍发aboutokinawa。测试告警提示显示接口实际收件人；161项测试全过，修正一条旧周报断言以匹配既有昨日/会员日报；发布门通过。仅nice-analytics发布，回退源码0321c7c/worker-prod-HB-742-20261210-members-masked；发布与指定单封测试信回执见HB-769交接报告。

- HB-778：19:00 日报新增当天 JST 收入（渠道／站点／总计、退款单列）；BJT 含 KISO＋Progress 只读，Plus 按授权降级显示暂未接入。真实匿名数据核对 BJT 12/08 PayPal 1笔1900円、Progress 11/28 Stripe 1笔550円一致；未改付款流程、生产数据、绑定、定时和收件人。发布回执见 HB-778 报告。
# HB-779 — 月收入 Excel 已获验收（2026-12-11）

基于已上线 HB-778，复用只读来源生成上月逐笔 Excel，固定会计收件人与 Wan cc。11月明细13笔54,950日元，Plus暂未接入；179项测试及独立验收通过。测试邮件01a262f9-532b-7c3e-9e2d-1b4816f96afb已仅发Wan并送达；Wan于2026-12-11回复“过”，批准开启每月1日19:00 JST的会计月报。本次仅将已验收候选开关置true，按analytics-only发布；不手动补发给会计。正式部署回执与回退锚记录于 /Users/jiajia/repos/HB-779/REPORT.md。


# HB-781 — Plus 收入只读接入（2026-12-11）
在 HB-779 基线上接入 Plus 三渠道付款、退款和现有登录邮箱映射。付款绑定仅允许固定 SELECT；日报无订单身份明细，月报保留授权字段。184项本地测试通过，含写入拒绝与真实 SQLite 对数。授权来源：交接箱 HB-781 v1、Wan「plus接」。仅发布 analytics-worker；支付程序/数据、db-private、其他绑定与 cron 不变。生产回执与回退锚见 HB-781 任务报告。
# HB-818 — 2026-12-13

月收入 Excel 候选增加业务列、付款平台细分、已核实商品名称及三块公式合计；31项相关回归通过。11月已核验快照21笔97,373日元，分类合计及输入变动重算一致。样本明确沿用HB-781已核快照。测试信已送达，Wan于12/13明确回复“过”，并批准以后每月1号发送上月表至本人及会计；沿用每月1日19:00 JST、会计主送/Wan抄送，不手动补发。运行代码保持已验收919dc1fe不变，本次仅更新验收记录；按analytics-only发布，回执见 /Users/jiajia/repos/HB-818/REPORT.md。

- Muse-1213-42（2026-12-14）：按 Wan 新指示将系统月报改为仅本人收件；补所在地依据、IP国家、自申告、海外地区、币种和订单号，保留既有汇总及每月1日19:00 JST时点。付款数据只读；独立10:05月总结不改。发布/送达回执由本任务结果报告记录。

HB-920 (2026-12-18): Daily visitor headline now uses yesterday JST BJT/Plus order creation and capture counts through existing read-only bindings; exams trial/shop/login first touches stay separate from visitor total. Per-source failures say 没读到. Recipient, cron, income/member sections, payment and entitlement code unchanged. No sample mail sent.

HB-955 (2026-12-21): Append private-sheet SNS daily body to the existing owner email. Eight-second fail-safe preserves delivery; no new credentials, recipients or schedules. 200 analytics tests and release gates pass. Production/sample pending; see docs/HB-955-sns-brief.md.

HB-955 follow-up (2026-12-21): First production dry-run exercised the SNS fallback; the single owner sample was delivered. Add fixed reason codes only to the existing protected report to locate the read failure; no mail content, recipient, timeout or access changes. 201 tests pass.
