export const FINISH_LABELS = { regulation: 'Regulation', overtime: 'Overtime', shootout: 'Shootout' };
export function emptyGameReport() {
    return { home_score: '', away_score: '', finish: 'regulation', penalties: [], notes: '', players: [] };
}
export function validateGameReport(report, teamIds) {
    if (!report || typeof report !== 'object' || Array.isArray(report)) return 'Invalid game report.';
    for (const side of ['home', 'away']) {
        const score = report[side + '_score'];
        if (!Number.isInteger(score) || score < 0 || score > 99) return 'Enter a whole-number score from 0 to 99 for each team.';
    }
    if (!Object.hasOwn(FINISH_LABELS, report.finish)) return 'Choose how the game finished.';
    if (report.finish !== 'regulation' && report.home_score === report.away_score) return 'An overtime or shootout result cannot be tied.';
    if (typeof report.notes !== 'string' || report.notes.length > 5000) return 'Keep game notes under 5,000 characters.';
    if (!Array.isArray(report.penalties) || report.penalties.length > 100) return 'A report can contain up to 100 penalties.';
    for (const penalty of report.penalties) {
        if (!penalty || !teamIds.map(String).includes(penalty.team_id)) return 'Choose a participating team for every penalty.';
        if (typeof penalty.player !== 'string' || !penalty.player.trim() || penalty.player.length > 120) return 'Enter a player name, jersey number, or Bench (up to 120 characters).';
        if (typeof penalty.infraction !== 'string' || !penalty.infraction.trim() || penalty.infraction.length > 120) return 'Enter each infraction (up to 120 characters).';
        if (!Number.isInteger(penalty.minutes) || penalty.minutes < 1 || penalty.minutes > 60) return 'Penalty minutes must be a whole number from 1 to 60.';
        if (!['1', '2', '3', 'OT'].includes(penalty.period)) return 'Choose a period for every penalty.';
        if (typeof penalty.time !== 'string' || (penalty.time !== '' && !/^\d{1,2}:[0-5]\d$/.test(penalty.time))) return 'Use M:SS or MM:SS for the optional clock time.';
    }
    return validateReportPlayers(report.players, teamIds);
}
export function reportScoreLabel(report) {
    return report ? `${report.home_score} – ${report.away_score} · Final${report.finish === 'regulation' ? '' : report.finish === 'overtime' ? ' (OT)' : ' (SO)'}` : 'Report not entered';
}

export const PLAYER_STATS = { goals: 'Goals', assists: 'Assists', shots: 'Shots', saves: 'Goalie saves' };
export function emptyReportPlayer(teamId, player = {}) {
    return { team_id: String(teamId), profile_id: player.profile_id == null ? null : String(player.profile_id),
        name: player.name ?? '', attended: null, goals: null, assists: null, shots: null, saves: null };
}
export function addRosterToReport(players, roster, teamId) {
    const existing = new Set(players.filter(player => player.team_id === String(teamId)).map(player => player.profile_id));
    const added = [];
    for (const member of roster) {
        const id = String(member.profile_id);
        if (existing.has(id)) continue;
        existing.add(id);
        added.push(emptyReportPlayer(teamId, { profile_id: id, name: member.profiles?.full_name || 'Unnamed player' }));
    }
    return [...players, ...added];
}
export function validateReportPlayers(players, teamIds) {
    // Reports saved before attendance was introduced remain readable and editable.
    if (players === undefined) return '';
    if (!Array.isArray(players) || players.length > 100) return 'A report can contain up to 100 players.';
    const seen = new Set();
    for (const player of players) {
        if (!player || typeof player !== 'object' || Array.isArray(player)
            || Object.keys(player).length !== 8) return 'Invalid player fields.';
        if (!teamIds.filter(id => id != null).map(String).includes(player.team_id)) return 'Choose a participating team for each player.';
        if (typeof player.name !== 'string' || !player.name.trim() || player.name.length > 120) return 'Enter each player name (up to 120 characters).';
        if (player.profile_id !== null && (typeof player.profile_id !== 'string' || !player.profile_id.trim() || player.profile_id.length > 128)) return 'Invalid player identifier.';
        if (player.profile_id !== null) {
            const key = JSON.stringify([player.team_id, player.profile_id]);
            if (seen.has(key)) return 'Each roster player can appear only once per team.';
            seen.add(key);
        }
        if (![null, true, false].includes(player.attended)) return 'Choose an attendance status for each player.';
        for (const key of Object.keys(PLAYER_STATS)) {
            if (player[key] !== null && (!Number.isInteger(player[key]) || player[key] < 0 || player[key] > 999)) return 'Stats must be blank or whole numbers from 0 to 999.';
        }
    }
    return '';
}
