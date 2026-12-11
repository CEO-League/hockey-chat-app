const POSITION_ALIASES = new Map([
    ['', ''], ['none', ''], ['unassigned', ''], ['n/a', ''], ['-', ''],
    ['f', 'forward'], ['forward', 'forward'],
    ['d', 'defense'], ['defense', 'defense'], ['defence', 'defense'],
    ['g', 'goalie'], ['goalie', 'goalie'], ['goaltender', 'goalie'],
]);

export function normalizeRosterPosition(value) {
    const normalized = String(value ?? '').trim().toLowerCase();
    return POSITION_ALIASES.get(normalized) ?? normalized;
}

export function isRosterPosition(value) {
    return ['', 'forward', 'defense', 'goalie'].includes(value);
}

export function buildRosterRows(rows) {
    return rows.map(row => {
        const position = normalizeRosterPosition(row.position);
        if (!row.removed && !isRosterPosition(position)) {
            throw new Error((row.full_name || 'This player') + ' has an unrecognized position. Choose a position or "No position assigned".');
        }
        return {
            id: row.id, full_name: row.full_name, email: row.email, phone: row.phone,
            jersey_number: row.jersey_number, position, removed: row.removed,
        };
    });
}