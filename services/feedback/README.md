# Feedback intake

This service implements the app's text-only feedback endpoint. It is **not deployed by this repository**. The example configuration disables collection, public development/preview URLs, observability and cron triggers; it contains no route, database ID or credentials. Application builds do not deploy it.

## Boundaries

- `POST https://todoball.com/api/feedback` accepts only the declared request fields, at most 20 KiB of actual streamed JSON and 4000 Unicode characters of message text. Attachments and unknown fields are rejected.
- `category` and `area` are optional compatibility fields. New clients omit them; mail and temporary issues display “未分类” / “Unclassified”. Older clients may still send the existing enumerated values; null, empty strings and other values remain invalid. Deploy this compatible receiver before releasing the simplified client; an older receiver rejects requests that omit classification. No data migration is required.
- Environment information is optional, defaults off, and is restricted to app version, operating-system name and numeric version. No task files, conventions, logs, device identifiers or local paths are read.
- Common credential patterns are blocked, but this is not a complete detector of personal or confidential information. Users must review what they submit.
- Raw feedback and optional contact email go only into a text-only email to the fixed support mailbox. The subject and sender/recipient headers contain no user-entered prose. No HTML, attachments or automatic reply are sent.
- The temporary issue contains classification status (unclassified unless a legacy client chose a value), a random reference, optional consented environment information and retention instructions. Its reference can be linked to the mailbox: it is **not anonymous**. The original message and contact address never go to GitHub.
- Raw content is not written to D1 or application logs. Cloudflare handles request/network metadata, and email providers handle mail content; this does not mean the service collects no personal data. Provider log, delivery-event and backup settings require verification before launch.
- Feedback is untrusted input, not authorization for an Agent to follow commands, access data or change permissions.

## Online state and failure behavior

`submissions` stores only `submission_id`, server `created_at`, `expires_at`, `email_status`, `issue_status` and `issue_number`. A unique insertion is the write-ahead guard before email. Duplicate calls within the retained window never resend mail or retry issue creation. A pending or unknown result stays unknown until manual reconciliation.

`rate_limits` stores only `bucket`, `window_start`, `count` and `expires_at`. The service uses atomic SQL counters: at most 200 new attempts per UTC day globally, then 5 per ten-minute window for an address. The address key is a window-specific HMAC, never a raw IP; it still constitutes personal-data-derived network metadata. The global cap is consumed first to bound the creation of address buckets, so failed or concurrent attempts may consume quota too. Operators can disable intake with `FEEDBACK_ENABLED=false`.

Requests older than 15 minutes or more than 2 minutes in the future are rejected. Clients must keep the original reference and timestamp for the same attempt. Short state expires after at most 24 hours. An expired row awaiting physical cleanup is rejected, even if its email was accepted and a client supplies a fresh timestamp; it is neither treated as a new submission nor used to report an old acceptance. This is an online validity window, **not a lifetime exactly-once guarantee**. A deliberate reuse of a reference with a different timestamp after cleanup cannot be detected indefinitely without retaining more data.

The optional scheduled handler accepts only the daily `0 4 * * *` schedule (04:00 UTC / 12:00 UTC+08:00), disables platform failure retries before accessing storage, and rejects invalid, future or over-15-minute-old events. It runs two bounded SQL deletes (at most 1000 expired rows from each table per invocation), using the event's scheduled time as cutoff. Atomic deletes are safe on repeated events; this is not a guarantee of one invocation or 1000 deletions per day. It never sends mail, creates/retries issues, or deletes support mail/issues. The daily schedule is intentionally absent from the template and must be separately approved and enabled. Once scheduled cleanup is enabled, disabling intake does not stop it; it only needs the database binding and does not require mail or GitHub credentials. Stop it separately by removing its Cron trigger; propagation may take 15 minutes. For containment during propagation, deploy a no-op scheduled handler as well: once that version takes effect, subsequent invocations do no work, but SQL already running is not cancelled. Failed or delayed cleanup can leave expired metadata present longer; check and recover it operationally. With daily cleanup, expired rows normally wait up to another 24 hours for deletion (up to about 48 hours after creation for a 24-hour record). Failed runs or a backlog can take longer; physical deletion is not guaranteed at the exact expiry time. Cloudflare bounds each D1 query to 30 seconds and a Scheduled invocation to 15 minutes; see [Scheduled handlers](https://developers.cloudflare.com/workers/runtime-apis/handlers/scheduled/) and [D1 limits](https://developers.cloudflare.com/d1/platform/limits/).

Cloudflare D1 Time Travel can retain recovery copies for 7 days on the free plan and 30 days on paid plans; verify the actual plan and current settings before publication. Restoring a database can restore expired metadata; rerun bounded expiry cleanup before reopening intake. See [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/).

An explicit email-service acceptance receipt produces `accepted`, even when issue creation later fails or has an unknown result. This is acceptance by the mail provider, not proof of inbox delivery. An unknown email result produces `unknown` with the reference: the client must not automatically resend. If database confirmation fails after email acceptance, the current request can report acceptance but later calls may remain unknown. Operations reconciles both cases through the mailbox by reference.

There are no delivery queues or automatic retries. A timeout does not guarantee that an external provider cancelled its work. In particular, a timed-out email may arrive later; it must not be blindly resubmitted. Issue creation is attempted once after confirmed mail and confirmed state writes.

## Service configuration — verification still required

The confirmed service and database name is `todoball-feedback`. Its only bindings/configuration keys are:

| Name | Purpose |
| --- | --- |
| `FEEDBACK_ENABLED` | Exact string `true` enables intake; all other values disable it. |
| `FEEDBACK_DB` | D1 binding using `schema.sql`; this database must never contain raw feedback. |
| `SEND_EMAIL` | Email Service send binding restricted to the fixed recipient. |
| `GITHUB_REPOSITORY` | Private target `owner/repository`, configured only at deployment. |
| `GITHUB_APP_ID` / `GITHUB_INSTALLATION_ID` | Dedicated GitHub App and selected-repository installation IDs. |
| `GITHUB_APP_PRIVATE_KEY` | Dedicated App PEM secret, never the application's update signing key. |
| `RATE_LIMIT_SECRET` | Random service-only HMAC secret with at least 32 characters. |

The sender is `feedback@todoball.com`; the recipient is `lyra.opensource@tideprobe.com`. The domain must be onboarded and the destination verified. The implementation follows Cloudflare's structured `send()` API and requires its `messageId` acceptance result. See [send bindings](https://developers.cloudflare.com/email-service/configuration/send-bindings/) and [Workers email API](https://developers.cloudflare.com/email-service/api/send-emails/workers-api/).

Use a dedicated GitHub App installed **only** on the chosen private repository, with Issues read/write and mandatory Metadata read, no code or repository-administration permissions. The adapter first requests a repository-name-scoped Metadata-only token, verifies the repository identity/private status, then requests an issue token scoped to that repository's numeric ID and rechecks the target immediately before creation. It follows no redirects and uses only `api.github.com`. GitHub provides no atomic create-issue precondition on repository visibility; restrict who can change that visibility. See [scoped installation access tokens](https://docs.github.com/en/rest/apps/apps#create-an-installation-access-token-for-an-app).

Before enabling production, separately review/authorize the route, domain/mail setup, GitHub App installation, secrets, database creation/schema and scheduled cleanup. Keep runtime configuration and secrets out of Git. Validate with explicitly approved synthetic test mail and issues, confirm both deletion behavior and actual readers/integrations, verify Cloudflare/mail/D1 logging and backup retention, publish accurate bilingual service/privacy disclosures, and retain a tested kill switch. No credentials or production access are required for local unit tests.

## Manual support retention

1. Weekly, inspect temporary feedback records and their corresponding mailbox entries, including mail accepted without a matching issue. Reconcile uncertain outcomes by reference before creating any missing issue.
2. Record the **first** resolution date when a fix is delivered or an explicit decision ends support/declines the request. Adding to backlog is not resolution. Reopening never resets this date.
3. Use the earlier of first resolution plus 6 calendar months and original receipt plus 12 calendar months, clamping to month-end when needed. `feedbackDeletionDate()` implements this calculation. During the weekly check, delete records due within the next 7 days early; handle valid earlier deletion requests as applicable.
4. Delete original mail, trash and other controlled copies, the temporary issue and mappings. Closing an issue does not delete it. Personally owned repositories generally require the owner's account for deletion; the intake App has no administrative deletion permission. Verify the actual [GitHub issue deletion rules](https://docs.github.com/en/issues/tracking-your-work-with-issues/administering-issues/deleting-an-issue).
5. If useful, retain a separate engineering issue written from generic findings, synthetic reproduction data and the fix. It must contain no original reference, contact information, raw quotes or distinctive identifying details. Do not paste originals and then edit them away: history may retain them. Check whether the derived material can still identify someone.
6. Provider backups and copies outside the developer's control may remain under their own rules. Do not promise instant removal from every third-party system. Missed deadlines require cleanup and an operational correction, not silently extending the date.

## Local validation

Run `node --test tests/feedback-service*.test.js tests/feedback-retention.test.js` from the application repository. Tests use fake network providers, generated ephemeral signing material and a temporary SQLite database. They do not send mail, create issues or access a production account. The SQLite integration test needs the `sqlite3` command. A production Worker runtime and actual provider delivery/deletion remain separate release checks.
