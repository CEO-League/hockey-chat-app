import { gameEndTime } from './scheduleHelpers.js';

function csvCell(value) {
    let text = String(value ?? '');
    // Keep spreadsheet applications from treating user-entered names as formulas.
    if (/^[\s]*[=+@-]/.test(text) || /^[\t\r\n]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
}

export function buildScheduleCsv(games) {
    const rows = [['Date', 'Start Time', 'End Time', 'Home Team', 'Away Team', 'Location', 'Rink']];
    for (const game of games) {
        rows.push([game.game_date, game.start_time, gameEndTime(game.start_time),
            game.home_team_name, game.away_team_name, game.location_name, game.rink]);
    }
    return rows.map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function downloadScheduleCsv(games) {
    // UTF-8 BOM allows Excel to recognize accented team and arena names.
    const blob = new Blob(['\uFEFF', buildScheduleCsv(games)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'league-schedule.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
}
