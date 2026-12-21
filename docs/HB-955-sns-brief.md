# HB-955 — append the daily SNS report

The existing 19:00 JST owner email reads today's `SNS日报` row (A: date, B: body) from the designated private spreadsheet and appends the body verbatim after the existing sections. It does not calculate SNS metrics. No current row/blank body displays `今天的 SNS 日报还没写`; read, authentication, parsing or deadline failure displays `今天没读到 SNS 表` and leaves the rest of the email intact.

The existing Google service account requests only `spreadsheets.readonly` for this read. Existing Search Console calls retain their original scope. OAuth and the sheet read share an eight-second deadline. The HTML text is escaped and preserves whitespace. No new secrets, sharing permissions, schedules, recipients, Worker bindings or release workflows are introduced.

Validation: 200 analytics tests pass, including verbatim body preservation, JST boundary, missing data, read/auth failures, duplicate dates, bounded hung requests, owner-only sample sending and unchanged preexisting sections. Existing release-reference and workflow gates pass. Wrangler dry-run bundles successfully (349.04 KiB before compression).

Release scope: `nice-analytics` only, through the original `worker-prod-*` annotated tag and GitHub Actions, with `Release-Target: analytics-only`. The handoff's December 21 instruction permits production first with the fallback, followed by one sample to `aboutokinawa@gmail.com`. Baseline commit: `bcbcec8d17406f65e48f3759730e1c05f0a6ed01`. Revert through the same approved release path if verification fails; do not deploy locally. No payment, entitlement or learner-record writes are added.

Reference: [Google Sheets values.get](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/get).
