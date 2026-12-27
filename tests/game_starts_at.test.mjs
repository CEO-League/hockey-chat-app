// Isolated PostgreSQL test; never connects to the application database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('game timestamps backfill and stay synchronized in Denver time',
    { skip: !process.env.PGLITE_MODULE }, async () => {
    const { PGlite } = await import(process.env.PGLITE_MODULE);
    const db = new PGlite();
    try {
        await db.exec(`
            set timezone = 'Asia/Tokyo';
            create table public.games (
                id integer primary key, game_date date, start_time time,
                starts_at timestamptz, notes text
            );
            insert into public.games values
                (1, '2026-12-27', '19:30', null, null),
                (2, '2026-07-01', '19:30', null, null),
                (3, '2026-12-27', '19:30', '2026-12-28T04:00:00Z', null),
                (4, null, '19:30', null, null);
        `);
        await db.exec(await readFile(new URL('../supabase/migrations/20261227000000_game_starts_at.sql', import.meta.url), 'utf8'));
        const timestamp = async (id) => {
            const { rows } = await db.query('select starts_at from public.games where id = $1', [id]);
            return rows[0].starts_at?.toISOString() ?? null;
        };
        assert.equal(await timestamp(1), '2026-12-28T02:30:00.000Z');
        assert.equal(await timestamp(2), '2026-07-02T01:30:00.000Z');
        assert.equal(await timestamp(3), '2026-12-28T04:00:00.000Z');
        assert.equal(await timestamp(4), null);
        await db.exec(`insert into public.games (id, game_date, start_time) values (5, '2026-12-31', '23:30');`);
        assert.equal(await timestamp(5), '2027-01-01T06:30:00.000Z');
        await db.exec(`insert into public.games (id, game_date, start_time, starts_at)
            values (6, '2026-12-27', '19:30', '2026-12-28T04:00:00Z');`);
        assert.equal(await timestamp(6), '2026-12-28T04:00:00.000Z');
        await db.exec(`update public.games set game_date = game_date, start_time = start_time, notes = 'edited' where id = 6;`);
        assert.equal(await timestamp(6), '2026-12-28T04:00:00.000Z');
        // Admin updates may send the old starts_at along with a changed date.
        await db.exec(`update public.games set game_date = '2026-07-01', starts_at = '2026-12-28T04:00:00Z' where id = 6;`);
        assert.equal(await timestamp(6), '2026-07-02T01:30:00.000Z');
        await db.exec(`update public.games set start_time = '20:00' where id = 6;`);
        assert.equal(await timestamp(6), '2026-07-02T02:00:00.000Z');
        await db.exec(`update public.games set starts_at = null where id = 6;`);
        assert.equal(await timestamp(6), '2026-07-02T02:00:00.000Z');
        await db.exec(`update public.games set game_date = '2026-12-27' where id = 4;`);
        assert.equal(await timestamp(4), '2026-12-28T02:30:00.000Z');
        await db.exec(`update public.games set start_time = null where id = 4;`);
        assert.equal(await timestamp(4), null);
        // Both sides of the spring and autumn daylight-saving transitions.
        await db.exec(`insert into public.games (id, game_date, start_time) values
            (7, '2026-03-08', '01:30'), (8, '2026-03-08', '03:30'),
            (9, '2026-11-01', '00:30'), (10, '2026-11-01', '02:30');`);
        assert.equal(await timestamp(7), '2026-03-08T08:30:00.000Z');
        assert.equal(await timestamp(8), '2026-03-08T09:30:00.000Z');
        assert.equal(await timestamp(9), '2026-11-01T06:30:00.000Z');
        assert.equal(await timestamp(10), '2026-11-01T09:30:00.000Z');
    } finally {
        await db.close();
    }
});
