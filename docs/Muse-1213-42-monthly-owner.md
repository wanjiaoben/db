# Muse-1213-42 — owner-only monthly income report

Wan's 2026-12-13 instruction stops accountant delivery and supersedes HB-818's prior recipients. The task also explicitly authorizes one November test email to Wan, with a fixed subject/body and a complete Excel attachment. The task authorizes this reporting-only system change before the January 1 delivery.

## Changes

- Scheduled and sample monthly exports use the owner as their only recipient, with no cc/bcc. The existing authenticated daily dry run exposes the same monthly recipient configuration with `sent:false`.
- Excel retains business, product, payment platform and all existing sums. It adds currency, location basis, IP country, self declaration, overseas region and order ID. Existing BJT/Plus location evidence is preserved, including disagreement between declaration and IP country. Missing values remain explicitly unrecorded.
- Monthly email and workbook explicitly identify unavailable external platforms. They do not count these as zero income. The existing daily privacy boundary continues to omit customer identity and location details.

## Verification and scope

Income/privacy tests cover owner-only delivery, at-most-once scheduling, missing sources, literal spreadsheet text, refunds, JPY sums, explicit location evidence and read-only payment capabilities. Workbook formulas are recalculated with Artifact Tool and tested with an input perturbation before delivery.

No payment program, entitlement logic, customer learning path, database schema, database contents, binding, route, cron or other scheduled summary is changed. The monthly first-day 19:00 JST schedule remains intact. The separate `monthly-income-summary-1st` summary at around 10:05 remains enabled and can duplicate the monthly Excel summary.

## Release and recovery

Release scope is `analytics-only` through the existing annotated-tag Actions gate. Baseline main: `d1a51fd7128566a11cd6def60deda4437373f0de`; baseline Worker version: `d73d9db5-336c-4a61-a445-ed8d1c3d02fa`. Compare bindings, cron, health and unrelated Worker versions before/after. A complete baseline rollback would restore accountant delivery, so it requires explicit review; prefer a narrow follow-up restoring only a faulty export change while retaining the owner-only recipient.
