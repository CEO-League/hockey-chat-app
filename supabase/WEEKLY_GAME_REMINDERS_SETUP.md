# Friday game reminders

The weekly automation checks Friday in America/Denver, finds games dated that Sunday, groups all scheduled teams, and snapshots one message per team with its Sunday game details. Bye teams receive nothing. The expected four-team count is a warning, never a cap that silently excludes teams. System profiles are excluded; all other roster members with a valid email are included whether or not they have linked a login. Emails are deduplicated within each team. Missing addresses are reported for admins to correct.

Default settings: enabled, Friday 9 AM Denver, two hours between teams. Admins can change the start hour, spacing, subject and message or pause future runs in Email Members. Supported placeholders are {{team_name}} and {{games}}; the message must include {{games}}. Preview uses saved settings. Activity stores the exact generated messages and accepted/pending/failed delivery counts. Existing queued jobs are immutable: changing or disabling settings affects future runs only. No manual send-now button is provided.

Deployment order:

1. Apply migrations/20261228000000_weekly_game_reminders.sql after the existing admin_email_queue migration. It also slows the shared email gate to two seconds, including concurrent workers.
2. Deploy send-admin-email and process-admin-email with the existing function secrets. The sender remains ADMIN_EMAIL_FROM; Resend and Vault secrets never reach the browser.
3. Apply setup/weekly_game_reminders_cron.sql. Existing admin_email_project_url and admin_email_worker_secret Vault entries are reused. Keep the existing process-admin-email delivery cron active (currently every five minutes). The new cron checks every fifteen minutes on UTC Friday/Saturday, then guards Denver Friday and the configured hour. Successful or no-game weeks stop further HTTP requests. Blocked runs retry on subsequent ticks that Friday.
4. Deploy the frontend through the existing GitHub Pages workflow. Inspect Email Members -> Friday game reminders and the saved preview.

A Sunday-date key and transaction lock make repeated scheduler calls idempotent. Queued recipient batches are at most 20 addresses each, but the worker sends private individual emails. Team releases are spaced by the configured gap after the prior team's reserved recipient slots. Actual sending can be later due to queue backlog or provider throttling. Resend's Retry-After and immutable idempotency keys remain in force. These safeguards do not increase provider daily/monthly quotas. Queue capacity is 1,000 pending/processing jobs; overflow blocks the entire run for retry. Plans extending past Denver Friday are blocked for an admin to adjust; a provider outage may delay already-queued emails beyond Friday. No automatic resend follows a completed weekly run, even if the schedule changes later; use manual email for late corrections.

Read-only verification (SQL editor or privileged tooling):

```sql
select public.weekly_game_reminder_status();
```

This returns recipient addresses to authorized admins, so do not publish the raw output. A production enqueue test is unnecessary: test scheduling in the isolated database engine instead. Browser roles cannot invoke these RPCs or read reminder tables directly. The send-admin-email endpoint verifies the caller and checks database-backed admin access before exposing settings, previews, saves, or history.

Tests: with PGLITE_MODULE pointing to an installed @electric-sql/pglite/dist/index.js file URL, run node --test tests/weekly_game_reminders.test.mjs tests/adminEmail.test.mjs. Then run npm run build and type-check both modified Edge Function entrypoints.
