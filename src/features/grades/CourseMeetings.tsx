import { DateField, TimeInput } from "../../ui/DateTimeInput";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { meetingFormats, meetings, type Meeting, type MeetingFormat, type MeetingInput, type ExceptionChange } from "../../api/meetings";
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
  const [params, setParams] = useSearchParams();
  const [selectedException, setSelectedException] = useState<{ id: string; date: string } | null>(null);
  const selection = selectedException ?? { id: params.get("seance"), date: params.get("date") ?? "" };
  const series = query.data?.find((meeting) => meeting.id === selection.id);

  function closeException() {
    if (params.has("seance")) {
      const next = new URLSearchParams(params);
      next.delete("seance");
      next.delete("date");
      setParams(next, { replace: true });
    }
    setSelectedException(null);
  }

  function openException(id: string, date: string) {
    closeException();
    setSelectedException({ id, date });
  }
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
      <button className="button" type="button" disabled={Boolean(editor || removing || series) || !query.isSuccess}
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
    {series && <ExceptionForm key={`${series.id}-${selection.date}`} meeting={series} initialDate={selection.date}
      onCancel={closeException} onSave={async (date, change) => {
        const route = window.location.hash;
        await meetings.changeException(course, series.id, date, change);
        await refresh();
        if (window.location.hash === route) closeException();
      }} />}
    {query.data?.length === 0 && !editor && <p className="quiet-text">Aucune séance planifiée.</p>}
    {Boolean(query.data?.length) && <ul className="hub-list meeting-list">
      {query.data?.map((meeting) => <li key={meeting.id} className="hub-row meeting-row">
        <div className="hub-row-name">
          <strong>{formatTime(minutesFromTime(meeting.startTime))}–{formatTime(minutesFromTime(meeting.endTime))} · {meetingFormats[meeting.format]}</strong>
          <small>{recurrenceLabel(meeting, dateFormat === "local" ? shortDay.format(dateFromKey(meeting.startDate)) : formatDate(meeting.startDate), formatDate)} · {meeting.timeZone}</small>
          {meeting.exceptions.length > 0 && <details className="meeting-exceptions">
            <summary>Exceptions ({meeting.exceptions.length})</summary>
            <ul>{meeting.exceptions.map((exception) => <li key={exception.originalDate}>
              <button type="button" className="button" disabled={Boolean(editor || removing || series)}
                onClick={() => openException(meeting.id, exception.originalDate)}>
                {formatDate(exception.originalDate)} · {exception.date ?
                  `Déplacée au ${formatDate(exception.date)} à ${formatTime(minutesFromTime(exception.startTime))}` : "Annulée"}
              </button>
            </li>)}</ul>
          </details>}
        </div>
        {removing === meeting.id ? <div className="grades-actions">
          <span>Supprimer {meeting.intervalWeeks ? "cette série" : "cette séance"} ?</span>
          <button className="button" type="button" disabled={busy} onClick={() => { setRemoving(null); setError(""); }}>Annuler</button>
          <button className="button grade-delete" type="button" disabled={busy} onClick={() => void remove(meeting.id)}>Supprimer</button>
        </div> : <div className="grades-actions">
          {meeting.intervalWeeks > 0 && <button className="button" type="button" disabled={Boolean(editor || removing || series)}
            onClick={() => openException(meeting.id, "")}>Gérer une occurrence</button>}
          <button className="button" type="button" disabled={Boolean(editor || removing || series)} onClick={() => setEditor(meeting)}>
            <Pencil size={15} aria-hidden="true" /> Modifier
          </button>
          <button className="button grade-icon-button grade-delete" type="button" disabled={Boolean(editor || removing || series)}
            aria-label={`Supprimer la séance du ${formatDate(meeting.startDate)} à ${formatTime(minutesFromTime(meeting.startTime))}`}
            onClick={() => setRemoving(meeting.id)}><Trash2 size={16} aria-hidden="true" /></button>
        </div>}
      </li>)}
    </ul>}
  </section>;
}

function MeetingForm({ meeting, title, shiftWeekdays, onSave, onCancel }: {
  meeting: MeetingInput | null; title?: string; shiftWeekdays?: boolean; onSave: (input: MeetingInput) => Promise<void>; onCancel: () => void;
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
  const startReference = useRef(input.startDate);
  const [recurring, setRecurring] = useState(input.intervalWeeks > 0);
  const [interval, setInterval] = useState(String(input.intervalWeeks || 1));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function update(changes: Partial<MeetingInput>) {
    setInput((current) => ({ ...current, ...changes }));
  }

  function changeStart(startDate: string) {
    const changes: Partial<MeetingInput> = { startDate, endDate: input.endDate < startDate ? startDate : input.endDate };
    if (startDate) {
      if (shiftWeekdays && recurring) {
        const offset = weekdayIndex(dateFromKey(startDate)) - weekdayIndex(dateFromKey(startReference.current));
        changes.weekdays = input.weekdays.map((day) => (day - 1 + offset + 7) % 7 + 1);
      }
      startReference.current = startDate;
    }
    update(changes);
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
    <h3>{title ?? (meeting ? "Modifier la séance" : "Nouvelle séance")}</h3>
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
        <DateField label={recurring ? "Date de début" : "Date de la séance"} required value={input.startDate} onChange={changeStart} />
        {recurring && <DateField label="Date de fin (incluse)" required min={input.startDate || undefined}
          value={input.endDate} onChange={(endDate) => update({ endDate })} />}
        <label className="project-field">Heure de début
          <TimeInput required value={input.startTime} onChange={(startTime) => update({ startTime })} />
        </label>
        <label className="project-field">Heure de fin
          <TimeInput required value={input.endTime} onChange={(endTime) => update({ endTime })} />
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

function ExceptionForm({ meeting, initialDate, onSave, onCancel }: {
  meeting: Meeting; initialDate: string;
  onSave: (date: string, change: ExceptionChange) => Promise<void>; onCancel: () => void;
}) {
  const { formatDate } = useDateTime();
  const [date, setDate] = useState(initialDate);
  const [scope, setScope] = useState("one");
  const [action, setAction] = useState("move");
  const [movingFuture, setMovingFuture] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const existing = meeting.exceptions.find((item) => item.originalDate === date);
  const region = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (initialDate) region.current?.focus();
  }, [initialDate]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (scope === "future" && action === "move") {
      setMovingFuture(true);
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (action === "restore") await onSave(date, { action: "restore" });
      else if (action === "cancel") await onSave(date, { action: scope === "future" ? "cancel_future" : "cancel" });
      else {
        const form = new FormData(event.currentTarget);
        await onSave(date, { action: "move", slot: {
          date: String(form.get("movedDate")), startTime: String(form.get("startTime")), endTime: String(form.get("endTime")),
        } });
      }
    } catch (failure) {
      setError(errorMessage(failure));
      setBusy(false);
    }
  }

  return <div ref={region} tabIndex={-1} role="region" aria-label="Modifier une occurrence">
    {movingFuture ? <MeetingForm meeting={{ ...meeting, startDate: date }} title="Modifier cette séance et les suivantes" shiftWeekdays
      onCancel={() => setMovingFuture(false)} onSave={(input) => onSave(date, { action: "move_future", input })} /> :
      <form className="hub-panel hub-form meeting-form" onSubmit={(event) => void submit(event)}>
        <h3>Modifier une occurrence</h3>
        <fieldset className="meeting-form-fields" disabled={busy}>
          <div className="organizer-fields">
            <DateField label="Date d’origine" required value={date}
              onChange={(value) => { setDate(value); if (action === "restore") setAction("move"); }} />
            {meeting.intervalWeeks > 0 && action !== "restore" && <label className="project-field">Appliquer à
              <select value={scope} onChange={(event) => setScope(event.target.value)}>
                <option value="one">Cette séance</option>
                <option value="future">Cette séance et les suivantes</option>
              </select>
            </label>}
            <label className="project-field">Action
              <select value={action} onChange={(event) => {
                setAction(event.target.value);
                if (event.target.value === "restore") setScope("one");
              }}>
                <option value="move">Déplacer</option>
                <option value="cancel">Annuler la séance</option>
                {existing && <option value="restore">Rétablir l’horaire d’origine</option>}
              </select>
            </label>
          </div>
          {action === "move" && scope === "one" && <div className="organizer-fields" key={date}>
            <DateField label="Nouvelle date" name="movedDate" required defaultValue={existing?.date ?? date} />
            <label className="project-field">Heure de début
              <TimeInput name="startTime" required defaultValue={existing?.date ? existing.startTime : meeting.startTime} />
            </label>
            <label className="project-field">Heure de fin
              <TimeInput name="endTime" required defaultValue={existing?.date ? existing.endTime : meeting.endTime} />
            </label>
          </div>}
          {action === "cancel" && scope === "future" && date && <p className="quiet-text">
            La série s’arrêtera avant le {formatDate(date)}.
          </p>}
          <small className="quiet-text">Fuseau horaire de la séance · {meeting.timeZone}</small>
          {error && <p className="error-text" role="alert">{error}</p>}
          <div className="form-actions">
            <button className="button" type="button" onClick={onCancel}>Fermer</button>
            <button className="button button-primary" type="submit">
              {busy ? "Enregistrement…" : action === "move" && scope === "future" ? "Continuer" : "Confirmer"}
            </button>
          </div>
        </fieldset>
      </form>}
  </div>;
}
