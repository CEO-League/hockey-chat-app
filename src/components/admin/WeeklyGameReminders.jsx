import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabaseClient";

const denverTime = (value) => new Date(value).toLocaleString("en-US", { timeZone: "America/Denver", dateStyle: "medium", timeStyle: "short" });

async function reminderRequest(body) {
    const { data, error } = await supabase.functions.invoke("send-admin-email", { body });
    if (error || data?.error) {
        let message = data?.error;
        if (!message && error?.context?.json) {
            try { message = (await error.context.json()).error; } catch { /* Use the fallback below. */ }
        }
        throw new Error(message || "Could not load weekly reminders. Check your connection and try again.");
    }
    return data;
}

export default function WeeklyGameReminders({ active }) {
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
                const data = await reminderRequest({ action: "reminder-status" });
                if (!cancelled) { setStatus(data); setDraft(previous => previous ?? data.settings); }
            } catch (failure) { if (!cancelled) setError(failure.message); }
            finally { if (!cancelled) setBusy(false); }
        }
        void load();
        return () => { cancelled = true; };
    }, [active, revision]);

    const change = (field, value) => { setDraft(previous => ({ ...previous, [field]: value })); setNotice(""); };
    async function save(event) {
        event.preventDefault();
        if (busy) return;
        setBusy(true); setError(""); setNotice("");
        try {
            const data = await reminderRequest({ action: "reminder-save", settings: draft });
            setDraft(data.settings);
            setNotice("Settings saved. Changes apply to future runs; emails already queued keep their original text and send times.");
            setRevision(value => value + 1);
        } catch (failure) { setError(failure.message); }
        finally { setBusy(false); }
    }

    return <section className="content-card admin-email-card" aria-labelledby="weekly-reminders-heading">
        <h3 id="weekly-reminders-heading">Friday game reminders</h3>
        <p>Every Friday, email the members of teams playing that Sunday. Teams on a bye are skipped. All times are Denver time.</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        {!draft && busy && <p role="status">Loading reminders...</p>}
        <button type="button" className="action-btn action-btn--outline" disabled={busy} onClick={() => setRevision(value => value + 1)}>Refresh preview and activity</button>
        {draft && <form onSubmit={save}>
            <fieldset className="admin-email-panel" disabled={busy}>
                <label className="admin-email-person"><input type="checkbox" checked={draft.enabled} onChange={event => change("enabled", event.target.checked)} /> Enable automatic Friday reminders</label>
                <p>Turning this off pauses future runs. Emails already queued will still be sent.</p>
                <div className="admin-form-grid">
                    <label className="form-field"><span>Friday start time (Denver)</span>
                        <select value={draft.start_hour} onChange={event => change("start_hour", Number(event.target.value))}>
                            {Array.from({ length: 21 }, (_, hour) => <option key={hour} value={hour}>{hour % 12 || 12}:00 {hour < 12 ? "AM" : "PM"}</option>)}
                        </select>
                    </label>
                    <label className="form-field"><span>Minutes between teams</span><input type="number" required min="5" max="180" step="1" value={draft.team_gap_minutes} onChange={event => change("team_gap_minutes", event.target.value === "" ? "" : Number(event.target.value))} /></label>
                </div>
                <label className="form-field"><span>Subject template</span><input required maxLength={200} value={draft.subject_template} onChange={event => change("subject_template", event.target.value)} /></label>
                <label className="form-field"><span>Message template</span><textarea required rows={10} maxLength={8000} value={draft.message_template} onChange={event => change("message_template", event.target.value)} /></label>
                <p>Use <code>{"{{team_name}}"}</code> for the team name and include <code>{"{{games}}"}</code> in the message for Sunday matchups, times, and locations.</p>
                <p>Each member receives an individual email. Reminders share the existing email queue, with rate-limit retries and at least two seconds between requests. Actual sending can take longer if the queue is busy.</p>
                <button type="submit" className="action-btn action-btn--primary">Save settings and update preview</button>
            </fieldset>
        </form>}
        {notice && <p role="status">{notice}</p>}
        {status?.preview && <div>
            <h4>Preview using saved settings: Sunday {status.preview.sunday}</h4>
            <p>{status.settings.enabled ? "Automation enabled" : "Automation paused"} | {status.preview.game_count} games ? {status.preview.team_count} teams ? {status.preview.recipient_count} emails</p>
            {(status.preview.warnings ?? []).map((warning, index) => <p key={index} role="status">{warning}</p>)}
            {status.preview.game_count === 0 && <p>No games scheduled for this Sunday. No reminders will be sent.</p>}
            {(status.preview.teams ?? []).map(team => <details key={team.team_id}>
                <summary>{team.team_name} | {team.recipient_count} recipients</summary>
                <p>Earliest send: {denverTime(team.available_at)} (Denver)</p>
                <p><strong>{team.subject}</strong></p>
                <p style={{ whiteSpace: "pre-wrap" }}>{team.message}</p>
                {team.skipped_members > 0 && <p>{team.skipped_members} members need a valid email address in their profile.</p>}
            </details>)}
        </div>}
        <h4>Automatic reminder activity</h4>
        <p>Accepted means Resend accepted the email; it does not confirm inbox delivery. Refresh activity to check progress.</p>
        {status && !status.runs?.length && <p>No automatic runs yet.</p>}
        {(status?.runs ?? []).map(run => <details key={run.sunday}>
            <summary>Sunday {run.sunday} | {run.status === "no_games" ? "No games; skipped" : run.status} | {run.delivery.accepted} accepted, {run.delivery.pending} queued, {run.delivery.failed} need attention</summary>
            {run.error && <p role="alert">{run.error}</p>}
            {(run.details.warnings ?? []).map((warning, index) => <p key={index}>{warning}</p>)}
            {(run.details.teams ?? []).map(team => <div key={team.team_id}>
                <h4>{team.team_name} | {team.recipient_count} recipients</h4>
                <p>{denverTime(team.available_at)} (Denver)</p>
                <p><strong>{team.subject}</strong></p>
                <p style={{ whiteSpace: "pre-wrap" }}>{team.message}</p>
            </div>)}
        </details>)}
    </section>;
}
