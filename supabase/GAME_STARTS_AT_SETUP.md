# Game start timestamps

Apply `supabase/migrations/20261227000000_game_starts_at.sql` to the Supabase project used by the app, using the usual migration process or the Supabase SQL editor. Adding the file locally does not activate it in the database.

The migration backfills missing `starts_at` values from `game_date` and `start_time` in `America/Denver`, and installs a trigger for future inserts and updates. Denver daylight-saving rules are applied independently of the database or browser time zone. Existing non-null timestamps are preserved unless the date or start time changes. Incomplete date/time values produce NULL. The trigger does not change game IDs, TeamSnap IDs, or access policies.

Verify in Admin Schedule: create a game, refresh, and confirm its timestamp and ordering; then change the date/time and refresh again. Rows with missing dates or start times must be completed before they can get a timestamp. PostgreSQL uses its standard-time interpretation for ambiguous or nonexistent wall times at daylight-saving transitions.

For the isolated database test, install `@electric-sql/pglite` in a temporary directory, set `PGLITE_MODULE` to the file URL of its `dist/index.js`, and run `node --test tests/game_starts_at.test.mjs`. Without that variable the test is explicitly skipped.
