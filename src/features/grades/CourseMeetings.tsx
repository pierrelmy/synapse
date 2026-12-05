import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { meetingFormats, meetings, type Meeting, type MeetingFormat, type MeetingInput } from "../../api/meetings";
import { errorMessage } from "../../api/registry";
import { minutesFromTime, useDateTime } from "../appearance/dateTime";
import { dateFromKey, shortDay, weekdayIndex, weekdays } from "../organizer/calendarDates";

function recurrenceLabel(meeting: Meeting, startLabel: string, formatDate: (date: string) => string) {
  const { intervalWeeks, startDate, endDate } = meeting;
  if (!intervalWeeks) return formatDate(startDate);
  const repeat = intervalWeeks === 1 ? "Chaque semaine" : `Toutes les ${intervalWeeks} semaines`;
  const days = meeting.weekdays.map((day) => weekdays[day - 1].toLowerCase()).join(", ");
  return `${repeat} · ${days} · du ${startLabel} au ${formatDate(endDate)}`;
}

export function CourseMeetings({ course }: { course: string }) {
  const { formatDate, formatTime, dateFormat } = useDateTime();
  const cache = useQueryClient();
  const key = ["course-meetings", course];
  const query = useQuery({ queryKey: key, queryFn: () => meetings.list(course), networkMode: "always", retry: false });
  const [editor, setEditor] = useState<"new" | Meeting | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function refresh() {
    await Promise.all([
      cache.invalidateQueries({ queryKey: key }),
      cache.invalidateQueries({ queryKey: ["calendar"] }),
    ]);
  }

  async function remove(id: string) {
    setBusy(true);
    setError("");
    try {
      await meetings.remove(course, id);
      setRemoving(null);
      await refresh();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return <section className="course-grades" aria-labelledby="course-meetings-title">
    <div className="course-grades-heading">
      <h2 id="course-meetings-title">Séances</h2>
      <button className="button" type="button" disabled={Boolean(editor || removing) || !query.isSuccess}
        onClick={() => setEditor("new")}><Plus size={15} aria-hidden="true" /> Ajouter une séance</button>
    </div>
    {query.isPending && <p className="quiet-text" role="status">Chargement des séances…</p>}
    {query.isError && <div className="read-error"><p role="alert">{errorMessage(query.error)}</p>
      <button className="button" type="button" onClick={() => void query.refetch()}>Réessayer</button></div>}
    {error && <p className="error-text" role="alert">{error}</p>}
    {editor && <MeetingForm key={editor === "new" ? "new" : editor.id}
      meeting={editor === "new" ? null : editor} onCancel={() => setEditor(null)}
      onSave={async (input) => {
        await meetings.save(course, editor === "new" ? null : editor.id, input);
        await refresh();
        setEditor(null);
      }} />}
    {query.data?.length === 0 && !editor && <p className="quiet-text">Aucune séance planifiée.</p>}
    {Boolean(query.data?.length) && <ul className="hub-list meeting-list">
      {query.data?.map((meeting) => <li key={meeting.id} className="hub-row meeting-row">
        <div className="hub-row-name">
          <strong>{formatTime(minutesFromTime(meeting.startTime))}–{formatTime(minutesFromTime(meeting.endTime))} · {meetingFormats[meeting.format]}</strong>
          <small>{recurrenceLabel(meeting, dateFormat === "local" ? shortDay.format(dateFromKey(meeting.startDate)) : formatDate(meeting.startDate), formatDate)} · {meeting.timeZone}</small>
        </div>
        {removing === meeting.id ? <div className="grades-actions">
          <span>Supprimer {meeting.intervalWeeks ? "cette série" : "cette séance"} ?</span>
          <button className="button" type="button" disabled={busy} onClick={() => { setRemoving(null); setError(""); }}>Annuler</button>
          <button className="button grade-delete" type="button" disabled={busy} onClick={() => void remove(meeting.id)}>Supprimer</button>
        </div> : <div className="grades-actions">
          <button className="button" type="button" disabled={Boolean(editor || removing)} onClick={() => setEditor(meeting)}>
            <Pencil size={15} aria-hidden="true" /> Modifier
          </button>
          <button className="button grade-icon-button grade-delete" type="button" disabled={Boolean(editor || removing)}
            aria-label={`Supprimer la séance du ${formatDate(meeting.startDate)} à ${formatTime(minutesFromTime(meeting.startTime))}`}
            onClick={() => setRemoving(meeting.id)}><Trash2 size={16} aria-hidden="true" /></button>
        </div>}
      </li>)}
    </ul>}
  </section>;
}

function MeetingForm({ meeting, onSave, onCancel }: {
  meeting: Meeting | null; onSave: (input: MeetingInput) => Promise<void>; onCancel: () => void;
}) {
  const { timeZone, dateInZone } = useDateTime();
  const [input, setInput] = useState<MeetingInput>(() => {
    const date = dateInZone(new Date());
    return meeting ?? {
      startDate: date, endDate: date, startTime: "09:00", endTime: "10:00",
      timeZone,
      format: "in_person", intervalWeeks: 0, weekdays: [],
    };
  });
  const [recurring, setRecurring] = useState(input.intervalWeeks > 0);
  const [interval, setInterval] = useState(String(input.intervalWeeks || 1));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function update(changes: Partial<MeetingInput>) {
    setInput((current) => ({ ...current, ...changes }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { startDate, endDate, startTime, endTime, timeZone, format, weekdays } = input;
      await onSave({
        startDate, startTime, endTime, timeZone, format, endDate: recurring ? endDate : startDate,
        intervalWeeks: recurring ? Number(interval) : 0, weekdays: recurring ? weekdays : [],
      });
    } catch (failure) {
      setError(errorMessage(failure));
      setBusy(false);
    }
  }

  return <form className="hub-panel hub-form meeting-form" onSubmit={(event) => void submit(event)}>
    <h3>{meeting ? "Modifier la séance" : "Nouvelle séance"}</h3>
    <fieldset className="meeting-form-fields" disabled={busy}>
      <div className="organizer-fields">
        <label className="project-field">Format
          <select value={input.format} onChange={(event) => update({ format: event.target.value as MeetingFormat })}>
            {Object.entries(meetingFormats).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="project-field">Récurrence
          <select value={recurring ? "weekly" : "once"} onChange={(event) => {
            const repeats = event.target.value === "weekly";
            setRecurring(repeats);
            if (repeats && !input.weekdays.length) update({ weekdays: [weekdayIndex(dateFromKey(input.startDate || dateInZone(new Date()))) + 1] });
          }}>
            <option value="once">Une seule fois</option>
            <option value="weekly">Hebdomadaire</option>
          </select>
        </label>
      </div>
      <div className="organizer-fields">
        <label className="project-field">{recurring ? "Date de début" : "Date de la séance"}
          <input type="date" required min="0001-01-01" max="9999-12-31" value={input.startDate}
            onChange={(event) => {
              const startDate = event.target.value;
              update({ startDate, endDate: input.endDate < startDate ? startDate : input.endDate });
            }} />
        </label>
        {recurring && <label className="project-field">Date de fin (incluse)
          <input type="date" required min={input.startDate} max="9999-12-31" value={input.endDate}
            onChange={(event) => update({ endDate: event.target.value })} />
        </label>}
        <label className="project-field">Heure de début
          <input type="time" required value={input.startTime} onChange={(event) => update({ startTime: event.target.value })} />
        </label>
        <label className="project-field">Heure de fin
          <input type="time" required value={input.endTime} onChange={(event) => update({ endTime: event.target.value })} />
        </label>
      </div>
      <small className="quiet-text">Fuseau horaire de la séance · {input.timeZone}</small>
      {recurring && <>
        <label className="project-field meeting-interval">Intervalle (en semaines)
          <input type="number" min="1" max="65535" step="1" required value={interval} onChange={(event) => setInterval(event.target.value)} />
        </label>
        <fieldset className="meeting-weekdays">
          <legend>Jours de la semaine</legend>
          {weekdays.map((day, index) => <label key={day}>
            <input type="checkbox" checked={input.weekdays.includes(index + 1)} onChange={(event) =>
              update({ weekdays: event.target.checked ? [...input.weekdays, index + 1] : input.weekdays.filter((value) => value !== index + 1) })} />
            {day}
          </label>)}
        </fieldset>
      </>}
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="form-actions">
        <button className="button" type="button" onClick={onCancel}>Annuler</button>
        <button className="button button-primary" type="submit">{busy ? "Enregistrement…" : "Enregistrer"}</button>
      </div>
    </fieldset>
  </form>;
}
