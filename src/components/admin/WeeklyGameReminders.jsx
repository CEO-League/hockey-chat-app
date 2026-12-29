import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabaseClient";

const denverTime = (value) => new Date(value).toLocaleString("en-US", { timeZone: "America/Denver", dateStyle: "medium", timeStyle: "short" });
const sundayLabel = (value) => new Date(`${value}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const runLabel = (status) => ({ queued: "Queued", no_games: "No games", no_followup: "No follow-up needed", blocked: "Needs attention" }[status] ?? status);

async function reminderRequest(body) {
    const { data, error } = await supabase.functions.invoke("send-admin-email", { body });
    if (error || data?.error) {
        let message = data?.error;
        if (!message && error?.context?.json) {
            try { message = (await error.context.json()).error; } catch { /* Use the fallback below. */ }
        }
        throw new Error(message || "Could not load reminders. Check your connection and try again.");
    }
    return data;
}

function TeamPreview({ team, saturday }) {
    return <details className="reminder-team">
        <summary>
            <span className="reminder-team-name">{team.team_name}</span>
            <span className="reminder-team-meta">
                {saturday && <span className={`reminder-badge ${team.going_count >= 10 ? "reminder-badge--ready" : "reminder-badge--pending"}`}>{team.going_count} going / 10</span>}
                <span>{team.recipient_count} {team.recipient_count === 1 ? "email" : "emails"}</span>
            </span>
        </summary>
        <div className="reminder-team-body">
            {team.recipient_count > 0 ? <p>Earliest send: {denverTime(team.available_at)} (Denver)</p>
                : <p>{saturday && team.going_count >= 10 ? "Team is ready. No follow-up will be sent." : "No eligible email recipients. No email will be sent."}</p>}
            {team.skipped_members > 0 && <p className="reminder-warning">{team.skipped_members} members need a valid email address.</p>}
            <div className="reminder-message"><strong>{team.subject}</strong><p>{team.message}</p></div>
        </div>
    </details>;
}

export default function WeeklyGameReminders({ active, day = "friday" }) {
    const saturday = day === "saturday";
    const title = saturday ? "Saturday" : "Friday";
    const actionPrefix = saturday ? "saturday-reminder" : "reminder";
    const [status, setStatus] = useState(null);
    const [draft, setDraft] = useState(null);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [busy, setBusy] = useState(false);
    const [revision, setRevision] = useState(0);

    useEffect(() => {
        if (!active) return;
        let cancelled = false;
        async function load() {
            setBusy(true);
            setError("");
            try {
                const data = await reminderRequest({ action: `${actionPrefix}-status` });
                if (!cancelled) { setStatus(data); setDraft(previous => previous ?? data.settings); }
            } catch (failure) { if (!cancelled) setError(failure.message); }
            finally { if (!cancelled) setBusy(false); }
        }
        void load();
        return () => { cancelled = true; };
    }, [active, revision, actionPrefix]);

    const dirty = draft && status && ["enabled", "start_hour", "team_gap_minutes", "subject_template", "message_template"].some(field => draft[field] !== status.settings[field]);
    const change = (field, value) => { setDraft(previous => ({ ...previous, [field]: value })); setNotice(""); };
    async function save(event) {
        event.preventDefault();
        if (busy) return;
        setBusy(true); setError(""); setNotice("");
        try {
            const data = await reminderRequest({ action: `${actionPrefix}-save`, settings: draft });
            setDraft(data.settings);
            setStatus(previous => previous ? { ...previous, settings: data.settings } : previous);
            setNotice("Settings saved. Changes apply to future runs. Already queued emails stay unchanged.");
            setRevision(value => value + 1);
        } catch (failure) { setError(failure.message); }
        finally { setBusy(false); }
    }

    return <section className={`content-card admin-email-card reminder-card reminder-card--${day}`} aria-labelledby={`${day}-reminders-heading`}>
        <header className="reminder-card-header">
            <div><span className="reminder-eyebrow">{saturday ? "02 / Attendance follow-up" : "01 / Game reminder"}</span><h3 id={`${day}-reminders-heading`}>{title}</h3></div>
            {status && <span className={`reminder-badge ${status.settings.enabled ? "reminder-badge--ready" : ""}`}>{status.settings.enabled ? "Enabled" : "Paused"}</span>}
        </header>
        <p className="reminder-description">{saturday ? "Under 10 going? Follow up with members who chose maybe or haven't responded. Each team is checked separately." : "Invite every roster member on the teams playing Sunday to update their attendance. Bye teams are skipped."}</p>
        {status && <p className="reminder-schedule">{status.settings.start_hour % 12 || 12}:00 {status.settings.start_hour < 12 ? "AM" : "PM"} Denver <span aria-hidden="true"> / </span> {status.settings.team_gap_minutes} min between teams</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        {!draft && busy && <p role="status">Loading reminders...</p>}
        <button type="button" className="action-btn action-btn--outline reminder-refresh" disabled={busy} onClick={() => setRevision(value => value + 1)}>{busy ? "Refreshing..." : "Refresh preview & activity"}</button>
        <details className="reminder-section" open>
            <summary>Customize {title} reminder {dirty && <span className="reminder-badge reminder-badge--pending">Unsaved changes</span>}</summary>
            {!draft && <p className="reminder-help" role="status">{busy ? "Loading reminder settings..." : `${title} settings could not be loaded. Refresh to try again. The reminder setup must be deployed before these controls are available.`}</p>}
            {draft && <form onSubmit={save}>
                <fieldset className="admin-email-panel" disabled={busy}>
                    <label className="reminder-toggle"><input type="checkbox" checked={draft.enabled} onChange={event => change("enabled", event.target.checked)} /><span><strong>Enable {title} reminders</strong><small>Pausing affects future runs only.</small></span></label>
                    <div className="reminder-form-grid">
                        <label className="form-field"><span>Start time (Denver)</span>
                            <select value={draft.start_hour} onChange={event => change("start_hour", Number(event.target.value))}>
                                {Array.from({ length: 21 }, (_, hour) => <option key={hour} value={hour}>{hour % 12 || 12}:00 {hour < 12 ? "AM" : "PM"}</option>)}
                            </select>
                        </label>
                        <label className="form-field"><span>Minutes between teams</span><input type="number" required min="5" max="180" step="1" value={draft.team_gap_minutes} onChange={event => change("team_gap_minutes", event.target.value === "" ? "" : Number(event.target.value))} /></label>
                    </div>
                    <label className="form-field"><span>Subject</span><input required maxLength={200} value={draft.subject_template} onChange={event => change("subject_template", event.target.value)} /></label>
                    <label className="form-field"><span>Message</span><textarea required rows={9} maxLength={8000} value={draft.message_template} onChange={event => change("message_template", event.target.value)} /></label>
                    <p className="reminder-help">Use <code>{"{{team_name}}"}</code> for the team. Include <code>{"{{games}}"}</code> in the message for matchups, times, and locations.</p>
                    <button type="submit" className="action-btn action-btn--primary">Save {title} settings</button>
                </fieldset>
            </form>}
        </details>
        {notice && <p className="reminder-notice" role="status">{notice}</p>}
        {status?.preview && <div className="reminder-preview">
            <div className="reminder-section-heading"><h4>Sunday, {sundayLabel(status.preview.sunday)}</h4><span>Saved preview</span></div>
            <div className="reminder-stats" aria-label="Reminder totals">
                <div><strong>{status.preview.game_count}</strong><span>Games</span></div>
                <div><strong>{status.preview.team_count}</strong><span>Teams</span></div>
                <div><strong>{status.preview.recipient_count}</strong><span>Emails{!status.settings.enabled ? " if enabled" : ""}</span></div>
            </div>
            {dirty && <p className="reminder-help">Save your changes to update this preview.</p>}
            {!status.settings.enabled && <p className="reminder-help">Paused. This preview shows who would receive an email if enabled.</p>}
            {saturday && <p className="reminder-help">Live RSVP counts. Eligibility is checked again when Saturday's emails are queued.</p>}
            {(status.preview.warnings ?? []).map((warning, index) => <p className="reminder-warning" key={index}>{warning}</p>)}
            {status.preview.game_count === 0 && <p className="reminder-empty">No games scheduled. No reminders needed.</p>}
            {(status.preview.teams ?? []).map(team => <TeamPreview key={team.team_id} team={team} saturday={saturday} />)}
        </div>}
        <details className="reminder-section reminder-activity">
            <summary>Reminder activity <span className="reminder-badge">{status?.runs?.length ?? 0} recent runs</span></summary>
            <p className="reminder-help">Accepted means the email provider accepted the email, not confirmed inbox delivery.</p>
            {status && !status.runs?.length && <p className="reminder-empty">No automatic runs yet.</p>}
            {(status?.runs ?? []).map(run => <details className="reminder-team" key={run.sunday}>
                <summary><span>{sundayLabel(run.sunday)}</span><span className={`reminder-badge ${run.status === "blocked" ? "reminder-badge--pending" : ""}`}>{runLabel(run.status)}</span></summary>
                <div className="reminder-team-body">
                    <p>{run.delivery?.accepted ?? 0} accepted / {run.delivery?.pending ?? 0} queued / {run.delivery?.failed ?? 0} need attention</p>
                    {run.error && <p className="form-error" role="alert">{run.error}</p>}
                    {(run.details.warnings ?? []).map((warning, index) => <p className="reminder-warning" key={index}>{warning}</p>)}
                    {(run.details.teams ?? []).map(team => <TeamPreview key={team.team_id} team={team} saturday={saturday} />)}
                </div>
            </details>)}
        </details>
    </section>;
}
