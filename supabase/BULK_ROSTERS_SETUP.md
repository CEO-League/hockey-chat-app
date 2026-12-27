# Bulk roster editing

Apply migrations/20261211000000_bulk_rosters.sql after the team-captains migration, then deploy the frontend. The migration has not been applied to the live Supabase project by this change.

In Teams, open a team and choose Bulk edit roster. Admins can edit any team; current captains can edit only their assigned teams. Other players can still view rosters. The editor supports multiple additions, contact/name edits, jersey and position edits, removals with undo, and one transactional save. New players require name, email, and phone. Existing emails are rejected for new profiles; an admin should assign that existing player instead. Removal deletes only team membership, preserving the profile. The existing captain-departure trigger removes captain assignments when their membership is removed.

The database rechecks access, rejects membership IDs from other teams, and compares the loaded roster before saving to prevent stale overwrites. Failed batches roll back entirely. Direct team_members writes are limited to admins by restrictive RLS policies; captain bulk writes use the checked RPC. Existing security-definer RPCs (including save_player_teams, whose definition is not in this repository) retain their own authorization behavior and must already enforce player/admin access. Captains cannot use this editor to modify shared profiles assigned to multiple main teams.

Validation: npm test with PGLITE_MODULE pointing to an installed @electric-sql/pglite module runs isolated PostgreSQL authorization and transaction tests without connecting to Supabase. Also run npm run build and npx eslint src/components/BulkRosterEditor.jsx.

After applying the migration, verify the editor with an admin, a captain, and an ordinary player; test a mixed add/edit/remove save and reopen the roster. Verify captain removal revokes access and that the existing profile-team settings RPC and Stream roster synchronization still work with the deployed schema.

## Blank phone field fix

If bulk saving returns error 23502 for profiles.phone, apply migrations/20261211000001_roster_phone_not_null.sql. It replaces only the save function and can be safely reapplied. Existing players with blank phone fields are saved with empty text instead of NULL; new players still require a phone number. Apply this migration after the original bulk-rosters migration on new installations as well. No frontend deployment is needed for this fix.

## Optional player positions

Apply migrations/20261211000002_optional_roster_position.sql to allow NULL positions on deployments that required a position. In the bulk editor, choose "No position assigned" or leave the default for new players. Both adding and updating players support an unassigned position. Existing assigned positions are preserved.