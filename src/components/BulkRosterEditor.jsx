import { useEffect, useState } from 'react';
import { IconPlus, IconTrash, IconArrowBackUp, IconDeviceFloppy, IconUsers } from '@tabler/icons-react';
import { supabase } from '../lib/supabaseClient';
import { buildRosterRows, isRosterPosition, normalizeRosterPosition } from '../utils/rosterEditor.js';

export default function BulkRosterEditor({ team, onClose, onSaved }) {
    const [original, setOriginal] = useState(null);
    const [rows, setRows] = useState([]);
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);
    useEffect(() => {
        let cancelled = false;
        async function load() {
            try {
                const result = await supabase.rpc('get_team_roster', { p_team_id: String(team.id) });
                if (result.error) throw result.error;
                if (!cancelled) {
                    setOriginal(result.data);
                    setRows(result.data.map(row => ({ ...row, key: row.id, position: normalizeRosterPosition(row.position) })));
                }
            } catch (failure) { if (!cancelled) setError(failure.message); }
        }
        load();
        return () => { cancelled = true; };
    }, [team.id]);
    function change(key, field, value) {
        setRows(current => current.map(row => row.key === key ? { ...row, [field]: value } : row));
    }
    async function save(event) {
        event.preventDefault();
        setSaving(true);
        setError('');
        try {
            const { error: failure } = await supabase.rpc('save_team_roster', {
                p_team_id: String(team.id), p_expected: original,
                p_rows: buildRosterRows(rows),
            });
            if (failure) throw failure;
            onSaved();
        } catch (failure) { setError(failure.message); }
        finally { setSaving(false); }
    }
    const removed = rows.filter(row => row.removed).length;
    const added = rows.filter(row => !row.id).length;
    return <section className="content-card bulk-roster-editor" aria-label="Bulk roster editor" aria-busy={saving}>
        <header className="bulk-roster-heading">
            <span className="bulk-roster-heading-icon"><IconUsers size={24} aria-hidden="true" /></span>
            <div><h3>Edit {team.name} roster</h3>
                <p>Update your lineup, add new players, and save everything together.</p></div>
        </header>
        <div className="bulk-roster-summary" aria-live="polite">
            <span>{rows.filter(row => !row.removed).length} players</span>
            {added > 0 && <span className="bulk-roster-badge--new">{added} new</span>}
            {removed > 0 && <span className="bulk-roster-badge--removed">{removed} to remove</span>}
        </div>
        {error && <p className="bulk-roster-error" role="alert">{error}</p>}
        {!original && !error && <p role="status">Loading roster...</p>}
        <form onSubmit={save}>
            <fieldset disabled={saving || !original}>
                <legend className="bulk-roster-legend">Players</legend>
                <div className="bulk-roster-rows">
                    {rows.map((row, index) => <div className={`bulk-roster-row${row.removed ? ' bulk-roster-row--removed' : ''}`} key={row.key}>
                        <div className="bulk-roster-player-heading">
                            <span className="bulk-roster-avatar" aria-hidden="true">{row.full_name.trim()
                                ? row.full_name.trim().split(/\s+/).map(part => part[0]).slice(0, 2).join('').toUpperCase()
                                : <IconPlus size={20} />}</span>
                            <div className="bulk-roster-player-title">
                                <strong>{row.full_name || `New player ${index + 1}`}</strong>
                                <small>{row.removed ? 'Marked for removal' : row.id ? 'Rostered player' : 'New addition'}</small>
                            </div>
                            <button type="button" className={`roster-button ${row.removed ? 'roster-button--secondary' : 'roster-button--danger'}`}
                                aria-label={`${row.removed ? 'Undo removal of' : 'Remove'} ${row.full_name || 'player ' + (index + 1)}`}
                                onClick={() => row.id ? change(row.key, 'removed', !row.removed)
                                    : setRows(current => current.filter(item => item.key !== row.key))}>
                                {row.removed ? <IconArrowBackUp size={17} aria-hidden="true" /> : <IconTrash size={17} aria-hidden="true" />}
                                {row.removed ? 'Undo' : 'Remove'}
                            </button>
                        </div>
                        {!row.removed && <div className="bulk-roster-fields">
                            {['full_name', 'email', 'phone', 'jersey_number'].map(field => <label className={`form-field bulk-roster-field--${field}`} key={field}>
                                {{ full_name: 'Player name', email: 'Email address', phone: 'Phone', jersey_number: 'Jersey #' }[field]}
                                <input type={field === 'email' ? 'email' : field === 'phone' ? 'tel' : field === 'jersey_number' ? 'number' : 'text'}
                                    placeholder={{ full_name: 'Full name', email: 'player@example.com', phone: 'Phone number', jersey_number: '00' }[field]}
                                    min={field === 'jersey_number' ? 0 : undefined} max={field === 'jersey_number' ? 99 : undefined}
                                    maxLength={field === 'full_name' ? 200 : field === 'email' ? 254 : 50}
                                    required={field === 'full_name' || (!row.id && ['email', 'phone'].includes(field))}
                                    value={row[field] ?? ''} onChange={e => change(row.key, field, e.target.value)} />
                            </label>)}
                            <label className="form-field">Position (optional)<select value={row.position ?? ''} onChange={e => change(row.key, 'position', e.target.value)}>
                                {!isRosterPosition(row.position) && <option value={row.position}>Unrecognized: {row.position}</option>}
                                <option value="">No position assigned</option><option value="forward">Forward</option>
                                <option value="defense">Defense</option><option value="goalie">Goalie</option>
                            </select></label>
                        </div>}
                    </div>)}
                </div>
                {original && rows.length === 0 && <p className="bulk-roster-empty">Start building your roster. Add your first player below.</p>}
                <button type="button" className="roster-button bulk-roster-add" disabled={rows.length >= 200}
                    onClick={() => setRows(current => [...current,
                        { key: crypto.randomUUID(), full_name: '', email: '', phone: '', jersey_number: '', position: '' }])}>
                    <IconPlus size={19} aria-hidden="true" /> Add player
                </button>
            </fieldset>
            <footer className="bulk-roster-footer">
                <p>Changes apply when you save.<br /><small>Removed players keep their league profiles.</small></p>
                <div className="bulk-roster-footer-actions">
                    <button type="button" className="roster-button roster-button--secondary" disabled={saving} onClick={onClose}>Cancel</button>
                    <button type="submit" className="roster-button roster-button--primary" disabled={saving || !original}>
                        <IconDeviceFloppy size={18} aria-hidden="true" />{saving ? 'Saving...' : 'Save roster'}
                    </button>
                </div>
            </footer>
        </form>
    </section>;
}