import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRosterRows, normalizeRosterPosition } from '../src/utils/rosterEditor.js';

test('optional positions and legacy abbreviations normalize for the bulk editor', () => {
    for (const value of [null, undefined, '', '  ', 'None', 'Unassigned', 'N/A', '-']) {
        assert.equal(normalizeRosterPosition(value), '');
    }
    for (const [input, expected] of [
        ['F', 'forward'], [' Forward ', 'forward'], ['D', 'defense'],
        ['Defence', 'defense'], [' G ', 'goalie'], ['Goaltender', 'goalie'],
    ]) assert.equal(normalizeRosterPosition(input), expected);
});

test('a mixed roster sends canonical and optional positions without mutating the loaded snapshot', () => {
    const rows = [
        { id: '1', full_name: 'Player A', position: ' F ' },
        { id: '2', full_name: 'Player B', position: null },
        { full_name: 'New player', position: '' },
        { id: '3', full_name: 'Player C', position: '   ' },
    ];
    assert.deepEqual(buildRosterRows(rows).map(row => row.position), ['forward', '', '', '']);
    assert.equal(rows[0].position, ' F ');
    assert.equal(rows[1].position, null);
});

test('unknown positions need an explicit choice and do not block removal', () => {
    assert.throws(() => buildRosterRows([{ full_name: 'Player A', position: 'custom' }]),
        /Player A.*No position assigned/);
    assert.doesNotThrow(() => buildRosterRows([{ position: 'custom', removed: true }]));
    assert.equal(buildRosterRows([{ position: '' }])[0].position, '');
});