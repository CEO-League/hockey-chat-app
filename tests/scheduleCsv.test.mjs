import test from 'node:test';
import assert from 'node:assert/strict';
import { buildScheduleCsv } from '../src/utils/scheduleCsv.js';

test('CSV preserves punctuation and Unicode and exports the displayed one-hour duration', () => {
    const csv = buildScheduleCsv([{ game_date: '2026-12-31', start_time: '23:30:00',
        end_time: '23:45:00', home_team_name: 'Ice, "Holes"', away_team_name: '?toiles',
        location_name: 'Arena\nWest', rink: null }]);
    assert.equal(csv, '"Date","Start Time","End Time","Home Team","Away Team","Location","Rink"\r\n'
        + '"2026-12-31","23:30:00","00:30:00","Ice, ""Holes""","?toiles","Arena\nWest",""\r\n');
});

test('CSV treats formula-like names as text and supports empty schedules', () => {
    for (const name of ['=1+1', '+SUM(1,1)', '-1+1', '@SUM(1)', '  =1+1', '\ttext']) {
        const csv = buildScheduleCsv([{ home_team_name: name }]);
        assert.ok(csv.includes('"\'' + name + '"'));
    }
    assert.equal(buildScheduleCsv([]).split('\r\n').length, 2);
});
