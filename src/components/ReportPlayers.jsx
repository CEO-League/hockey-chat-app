import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import { addRosterToReport, emptyReportPlayer, PLAYER_STATS } from '../utils/gameReport.js';

export function ReportPlayersSummary({ players = [], teams }) {
    return <div className="report-player-summary">
        <h4>Attendance and player stats</h4>
        {teams.map(team => {
            const entries = players.filter(player => player.team_id === String(team.id));
            return <section key={team.id} aria-label={team.name + ' attendance'}>
                <h5>{team.name} ? {entries.filter(player => player.attended === true).length} attended</h5>
                {!entries.length ? <p>No attendance or player stats recorded.</p> : <ul>
                    {entries.map((player, index) => <li key={index}>
                        <strong>{player.name}</strong> ? {player.attended === null ? 'Attendance not recorded' : player.attended ? 'Attended' : 'Did not attend'}
                        <span>{Object.entries(PLAYER_STATS).filter(([key]) => player[key] != null)
                            .map(([key, label]) => `${label}: ${player[key]}`).join(' ? ') || 'No player stats recorded.'}</span>
                    </li>)}
                </ul>}
            </section>;
        })}
    </div>;
}

export default function ReportPlayers({ players, teams, initialTeamId, onChange }) {
    const availableTeams = teams.filter(team => team.id != null);
    const [teamId, setTeamId] = useState(() => String(availableTeams.find(team => String(team.id) === String(initialTeamId))?.id ?? availableTeams[0]?.id ?? ''));
    const [roster, setRoster] = useState(null);
    const [error, setError] = useState('');
    const [retry, setRetry] = useState(0);
    useEffect(() => {
        let cancelled = false;
        async function load() {
            try {
                const { data, error: failure } = await supabase.from('team_members')
                    .select('profile_id, profiles(full_name)').eq('team_id', teamId);
                if (failure) throw failure;
                if (!cancelled) {
                    setRoster({ teamId, members: data ?? [] });
                    setError('');
                }
            } catch (failure) { if (!cancelled) setError('Could not load roster: ' + failure.message); }
        }
        if (teamId) load();
        return () => { cancelled = true; };
    }, [teamId, retry]);
    function updatePlayer(index, patch) {
        onChange(players.map((player, i) => i === index ? { ...player, ...patch } : player));
    }
    const selected = players.map((player, index) => ({ player, index })).filter(({ player }) => player.team_id === teamId);
    return <section className="report-players" aria-label="Attendance and player stats">
        <h4>Attendance and player stats</h4>
        <label>Team<select value={teamId} onChange={event => { setTeamId(event.target.value); setError(''); }}>
            {availableTeams.map(team => <option key={team.id} value={String(team.id)}>{team.name}</option>)}
        </select></label>
        <p>Switch teams to record both sides. Changes for both teams are kept until you save or cancel the report.</p>
        <p>Record who actually played. Attendance starts as unknown; leave stats blank if they were not collected.</p>
        {error && <p role="alert">{error} <button type="button" onClick={() => { setError(''); setRetry(value => value + 1); }}>Retry roster</button></p>}
        <div className="report-actions">
            <button type="button" className="action-btn action-btn--secondary" disabled={roster?.teamId !== teamId || players.length >= 100}
                onClick={() => {
                    const next = addRosterToReport(players, roster.members, teamId);
                    if (next.length > 100) { setError('A report can contain up to 100 players.'); return; }
                    onChange(next);
                }}>Add team roster</button>
            <button type="button" className="action-btn action-btn--secondary" disabled={!teamId || players.length >= 100}
                onClick={() => onChange([...players, emptyReportPlayer(teamId)])}>Add substitute / player</button>
        </div>
        {!selected.length && <p>No players recorded for this team yet.</p>}
        {selected.map(({ player, index }) => <fieldset className="report-penalty" key={index}>
            <legend>{player.name || 'New player'}</legend>
            <div className="report-player-fields">
                <label>Player name<input required maxLength={120} value={player.name}
                    onChange={event => updatePlayer(index, { name: event.target.value })} /></label>
                <label>Attendance<select value={player.attended === null ? 'unknown' : String(player.attended)}
                    onChange={event => updatePlayer(index, { attended: event.target.value === 'unknown' ? null : event.target.value === 'true' })}>
                    <option value="unknown">Not recorded</option><option value="true">Attended</option><option value="false">Did not attend</option>
                </select></label>
                {Object.entries(PLAYER_STATS).map(([key, label]) => <label key={key}>{label}<input type="number" min="0" max="999" step="1"
                    value={player[key] ?? ''} placeholder="Not recorded"
                    onChange={event => updatePlayer(index, { [key]: event.target.value === '' ? null : Number(event.target.value) })} /></label>)}
            </div>
            <button type="button" className="action-btn action-btn--ghost" aria-label={'Remove ' + (player.name || 'player')}
                onClick={() => onChange(players.filter((_, i) => i !== index))}>Remove player</button>
        </fieldset>)}
    </section>;
}
