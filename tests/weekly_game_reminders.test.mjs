import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const admin = '00000000-0000-0000-0000-000000000001';
const friday = '2027-01-01T16:00:00Z'; // 9 AM Denver

test('Friday reminders select Sunday teams, pace delivery, and never duplicate runs',
    { skip: !process.env.PGLITE_MODULE }, async () => {
    const { PGlite } = await import(process.env.PGLITE_MODULE);
    const db = new PGlite();
    try {
        await db.exec(`
            create role anon; create role authenticated; create role service_role;
            create schema auth; create table auth.users(id uuid primary key);
            insert into auth.users values ('${admin}');
            create table public.teams(id integer primary key, name text);
            create table public.profiles(id integer primary key, email text, is_system_account boolean default false);
            create table public.team_members(id integer primary key, team_id integer references teams, profile_id integer references profiles);
            create table public.games(id integer primary key, game_date date, start_time time, home_team_id integer references teams,
                away_team_id integer references teams, home_team_name text, away_team_name text, location_name text, rink text);
            insert into teams values (1,'Alpha'),(2,'Bravo'),(3,'Charlie'),(4,'Delta'),(5,'Bye');
            insert into profiles select n,'player' || n || '@example.com',false from generate_series(1,30) n;
            insert into team_members select n,case when n<=25 then 1 else n-24 end,n from generate_series(1,29) n;
            insert into profiles values (31,'PLAYER1@example.com',false),(32,null,false),(33,'system@example.com',true);
            insert into team_members values (31,1,31),(32,1,32),(33,1,33);
            insert into games values (1,'2027-01-03','17:00',1,2,'Alpha','Bravo','Arena','A'),
                (2,'2027-01-03','19:00',3,4,'Charlie','Delta','Arena','B'),
                (3,'2027-01-02','19:00',5,1,'Bye','Alpha','Arena','A');
        `);
        await db.exec(await readFile(new URL('../supabase/migrations/20261009000000_admin_email_queue.sql', import.meta.url),'utf8'));
        await db.exec(await readFile(new URL('../supabase/migrations/20261228000000_weekly_game_reminders.sql', import.meta.url),'utf8'));
        const preview = async (day='2027-01-03', now=friday) => (await db.query('select public.preview_weekly_game_reminders($1,$2) as result',[day,now])).rows[0].result;
        const enqueue = async (now=friday) => (await db.query('select public.enqueue_weekly_game_reminders($1,$2) as result',['League <league@example.com>',now])).rows[0].result;
        let plan = await preview();
        assert.equal(plan.team_count,4);
        assert.equal(plan.game_count,2);
        assert.equal(plan.recipient_count,28);
        assert.deepEqual(plan.teams.map(t=>t.team_name),['Alpha','Bravo','Charlie','Delta']);
        assert.equal(plan.teams[0].recipient_count,25);
        assert.equal(plan.teams[0].skipped_members,1);
        assert.match(plan.teams[0].message,/5:00 PM Denver time/);
        assert.match(plan.teams[0].message,/Alpha vs Bravo/);
        assert.equal(Date.parse(plan.teams[1].available_at)-Date.parse(plan.teams[0].available_at),7250000);
        assert.equal((await enqueue('2027-01-01T15:59:00Z')).status,'not_due');
        assert.equal((await enqueue('2027-01-02T16:00:00Z')).status,'not_due');
        assert.equal((await enqueue()).queued,28);
        assert.equal((await enqueue()).status,'already_processed');
        assert.equal((await db.query('select count(*)::int as n from admin_email_jobs')).rows[0].n,28);
        const chunks = (await db.query('select cardinality(recipients) as n from admin_email_batches order by n desc')).rows;
        assert.deepEqual(chunks.map(r=>r.n),[20,5,1,1,1]);
        const jobs = (await db.query('select available_at from admin_email_jobs order by available_at')).rows;
        assert.equal(jobs[1].available_at-jobs[0].available_at,2000);
        const saved = (await db.query('select weekly_game_reminder_status() as s')).rows[0].s;
        assert.equal(saved.runs[0].delivery.pending,28);
        // Later edits never change already-queued message snapshots.
        const settings={...saved.settings,message_template:'Hello {{team_name}}!\n{{games}}'};
        await db.query('select save_weekly_game_reminder_settings($1,$2)',[JSON.stringify(settings),admin]);
        assert.match((await db.query('select message from admin_email_batches limit 1')).rows[0].message,/Get your gear ready/);
        await assert.rejects(db.query('select save_weekly_game_reminder_settings($1,$2)',[JSON.stringify({...settings,message_template:'No games placeholder'}),admin]),/Include/);
        // Zero-game Fridays are logged once, with no jobs.
        assert.equal((await enqueue('2027-01-08T16:00:00Z')).status,'no_games');
        assert.equal((await enqueue('2027-01-08T17:00:00Z')).status,'already_processed');
        assert.equal((await db.query('select count(*)::int as n from admin_email_jobs')).rows[0].n,28);
        // Summer Denver offset and multiple Sunday games still give one team email.
        await db.exec(`insert into games values (4,'2027-07-04','17:00',1,2,'Alpha','Bravo','Arena','A'),
            (5,'2027-07-04','19:00',1,3,'Alpha','Charlie','Arena','B');`);
        plan=await preview('2027-07-04','2027-07-02T15:00:00Z');
        assert.equal(plan.team_count,3);
        assert.match(plan.teams[0].message,/Alpha vs Bravo/);
        assert.match(plan.teams[0].message,/Alpha vs Charlie/);
        assert.equal(Date.parse(plan.teams[0].available_at),Date.parse('2027-07-02T15:00:00Z'));
        assert.ok(plan.warnings.some(w=>w.includes('found 3')));
        // A late retry cannot dump a day of spaced teams after Friday.
        assert.equal((await enqueue('2027-07-03T05:00:00Z')).status,'blocked');
        assert.equal((await db.query("select count(*)::int as n from admin_email_batches where reminder_sunday='2027-07-04'")).rows[0].n,0);
        // The blocked run can be retried after correcting settings, without partial jobs.
        await db.exec('update weekly_game_reminder_settings set team_gap_minutes=5');
        assert.equal((await enqueue('2027-07-03T05:00:00Z')).status,'queued');
        await db.exec('update weekly_game_reminder_settings set enabled=false');
        assert.equal((await enqueue('2027-07-09T15:00:00Z')).status,'not_due');
        // Queue pressure is atomic: no partially queued team reminders.
        await db.exec("update weekly_game_reminder_settings set enabled=true; insert into games values (6,'2027-07-11','17:00',1,2,'Alpha','Bravo','Arena','A');");
        await db.exec(`insert into admin_email_jobs(batch_id,recipient)
            select (select id from admin_email_batches limit 1), 'filler' || n || '@example.com' from generate_series(1,980) n;`);
        assert.equal((await enqueue('2027-07-09T15:00:00Z')).status,'blocked');
        assert.equal((await db.query("select count(*)::int as n from admin_email_batches where reminder_sunday='2027-07-11'")).rows[0].n,0);
        await db.exec("update admin_email_jobs set status='sent' where recipient like 'filler%';");
        assert.equal((await enqueue('2027-07-09T15:00:00Z')).status,'queued');
        // Shared gate protects even overlapping workers, and completion preserves two-second spacing.
        await db.exec("update admin_email_jobs set available_at=now()-interval '1 minute' where status='pending';");
        const job=(await db.query('select claim_admin_email() as j')).rows[0].j;
        assert.ok(job?.id);
        assert.equal((await db.query('select claim_admin_email() as j')).rows[0].j,null);
        assert.equal((await db.query("select finish_admin_email($1,$2,'sent',0,false,null,'test-provider') as done",[job.id,job.token])).rows[0].done,true);
        assert.equal((await db.query('select claim_admin_email() as j')).rows[0].j,null);
        assert.ok((await db.query('select extract(epoch from available_at-clock_timestamp()) as remaining from admin_email_gate')).rows[0].remaining>1.5);
        // Browser roles cannot inspect recipients, alter settings, or enqueue reminders.
        await db.exec('set role authenticated');
        await assert.rejects(db.query('select weekly_game_reminder_status()'),/permission denied/);
        await assert.rejects(db.query('select enqueue_weekly_game_reminders($1,$2)',['a',friday]),/permission denied/);
        await assert.rejects(db.query('select * from weekly_game_reminder_settings'),/permission denied/);
    } finally { await db.close(); }
});
