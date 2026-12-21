import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyGameReport, validateGameReport, reportScoreLabel, emptyReportPlayer, addRosterToReport } from '../src/utils/gameReport.js';
const valid = () => ({ ...emptyGameReport(), home_score: 3, away_score: 1 });
const penalty = () => ({ team_id: '1', player: 'Bench', infraction: 'Too many players', minutes: 2, period: '2', time: '9:05' });
test('blank scores are not mistaken for a 0-0 final; zero and regulation ties are accepted', () => {
    assert.ok(validateGameReport(emptyGameReport(), [1, 2]));
    assert.equal(validateGameReport({ ...valid(), home_score: 0, away_score: 0 }, [1, 2]), '');
    for (const value of [-1, 1.5, 100, '3', null, NaN]) assert.ok(validateGameReport({ ...valid(), home_score: value }, [1, 2]));
});
test('finish, notes, and penalty details are validated', () => {
    assert.equal(validateGameReport({ ...valid(), penalties: [penalty()] }, [1, 2]), '');
    for (const patch of [{ team_id: '3' }, { player: ' ' }, { infraction: '' }, { minutes: 0 }, { minutes: 1.5 },
        { period: '4' }, { time: '2:60' }, { time: '100:00' }, { time: null }]) {
        assert.ok(validateGameReport({ ...valid(), penalties: [{ ...penalty(), ...patch }] }, [1, 2]), JSON.stringify(patch));
    }
    assert.equal(validateGameReport({ ...valid(), penalties: [{ ...penalty(), time: '', period: 'OT' }] }, [1, 2]), '');
    for (const patch of [{ finish: 'unknown' }, { finish: 'toString' }, { notes: 'a'.repeat(5001) }, { penalties: Array(101).fill(penalty()) },
        { home_score: 1, finish: 'overtime' }, { home_score: 1, finish: 'shootout' }]) {
        assert.ok(validateGameReport({ ...valid(), ...patch }, [1, 2]));
    }
});
test('score summaries preserve home/away ordering and finish', () => {
    assert.equal(reportScoreLabel(null), 'Report not entered');
    assert.equal(reportScoreLabel(valid()), '3 – 1 · Final');
    assert.equal(reportScoreLabel({ ...valid(), finish: 'shootout' }), '3 – 1 · Final (SO)');
});

test('both teams retain attendance and optional stats, including recorded zeros', () => {
    const players = [{ ...emptyReportPlayer(1, { profile_id: 100, name: 'Home player' }), attended: true, goals: 0, saves: 20 },
        { ...emptyReportPlayer(2, { name: 'Away substitute' }), attended: false }];
    assert.equal(validateGameReport({ ...valid(), players }, [1, 2]), '');
    const legacy = valid(); delete legacy.players;
    assert.equal(validateGameReport(legacy, [1, 2]), '');
    for (const patch of [{ team_id: '3' }, { name: ' ' }, { attended: 'yes' }, { goals: -1 }, { saves: 1000 },
        { assists: 1.5 }, { shots: '0' }, { profile_id: '' }, { extra: 1 }]) {
        assert.ok(validateGameReport({ ...valid(), players: [{ ...players[0], ...patch }] }, [1, 2]), JSON.stringify(patch));
    }
    for (const key of Object.keys(players[0])) {
        const missing = { ...players[0] }; delete missing[key];
        assert.ok(validateGameReport({ ...valid(), players: [missing] }, [1, 2]), key);
    }
    assert.ok(validateGameReport({ ...valid(), players: [players[0], players[0]] }, [1, 2]));
    assert.ok(validateGameReport({ ...valid(), players: null }, [1, 2]));
    assert.ok(validateGameReport({ ...valid(), players: Array(101).fill(players[1]) }, [1, 2]));
});

test('adding rosters preserves both teams edits and does not duplicate players or infer attendance', () => {
    const home = { ...emptyReportPlayer(1, { profile_id: 100, name: 'Home' }), attended: true, goals: 2 };
    const away = emptyReportPlayer(2, { profile_id: 103, name: 'Away' });
    const roster = [{ profile_id: 100, profiles: { full_name: 'Renamed home' } },
        { profile_id: 101, profiles: { full_name: 'New player' } }, { profile_id: 101 }];
    const next = addRosterToReport([home, away], roster, 1);
    assert.deepEqual(next.slice(0, 2), [home, away]);
    assert.equal(next.length, 3);
    assert.equal(next[2].name, 'New player');
    assert.equal(next[2].attended, null);
    assert.equal(next[2].goals, null);
    assert.deepEqual(addRosterToReport(next, roster, 1), next);
});
