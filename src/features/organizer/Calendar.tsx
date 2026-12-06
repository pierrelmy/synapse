import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Download, Inbox, ListChecks } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { meetings, type CalendarFilters, type CalendarView } from "../../api/meetings";
import { organizer } from "../../api/organizer";
import { errorMessage } from "../../api/registry";
import { memberPath, workspace } from "../../api/workspace";
import { PageHeading } from "../../ui/PageHeading";
import { clockInZone, useDateTime } from "../appearance/dateTime";
import { Agenda, CalendarMonth, CalendarTimeline } from "./CalendarViews";
import { groupCalendarEvents } from "./calendarEvents";
import { dateFromKey, dateKey, monthStart, shiftDays, shortDay, weekdayIndex } from "./calendarDates";
import "./organizer.css";

const monthLabel = new Intl.DateTimeFormat("fr-CA", { month: "long", year: "numeric", timeZone: "UTC" });
const datedDay = new Intl.DateTimeFormat("fr-CA", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const viewLabels: Record<CalendarView, string> = { month: "Mois", week: "Semaine", day: "Jour" };
const selectionKey = ["calendar-course-selection"];

function period(view: CalendarView, date: Date) {
  if (view === "month") {
    return { start: monthStart(date), end: shiftDays(monthStart(date, 1), -1) };
  }
  if (view === "week") {
    const start = shiftDays(date, -weekdayIndex(date));
    return { start, end: shiftDays(start, 6) };
  }
  return { start: date, end: date };
}

export function Calendar() {
  const [params, setParams] = useSearchParams();
  const [now, setNow] = useState(() => new Date());
  const [chosenDate, setSelected] = useState<string | null>(null);
  const { timeZone, formatDate, dateFormat } = useDateTime();
  const nowInZone = useMemo(() => clockInZone(timeZone), [timeZone])(now);
  const today = nowInZone.date;
  const selected = chosenDate ?? today;
  useEffect(() => {
    const refresh = () => setNow(new Date());
    const timer = window.setInterval(refresh, 15_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  const [exporting, setExporting] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const modeName = useId();
  const cache = useQueryClient();
  const filters = useQuery({ queryKey: ["sessions"], queryFn: workspace.sessions, networkMode: "always", retry: false });
  const selection = useQuery({ queryKey: selectionKey, queryFn: meetings.selection, networkMode: "always", retry: false });
  const updateSelection = useMutation({
    mutationFn: meetings.changeSelection,
    networkMode: "always",
    onMutate: () => cache.cancelQueries({ queryKey: selectionKey }),
    onSuccess: (saved) => cache.setQueryData(selectionKey, saved),
  });
  const scopedLink = params.has("session") || params.has("project");
  const view = selection.data?.view ?? "month";
  const sessionParam = scopedLink ? params.get("session") : selection.data?.sessionId;
  const session = filters.data?.sessions.find(({ id }) => id === sessionParam)?.id ?? "";
  const members = filters.data?.members.filter((member) => !session || member.sessionId === session) ?? [];
  const projects = members.filter((member) => member.kind === "project");
  const courses = members.filter((member) => member.kind === "course");
  const projectParam = scopedLink ? params.get("project") : selection.data?.projectId;
  const project = projects.find(({ id }) => id === projectParam)?.id ?? "";
  const savingSelection = !selection.isSuccess || updateSelection.isPending;
  const date = dateFromKey(selected);
  const { start, end } = period(view, date);
  const firstDate = dateKey(start);
  const lastDate = dateKey(end);
  // Meetings are queried by their original civil date, then placed in the display zone.
  const queryRange = { start: dateKey(shiftDays(start, -2)), end: dateKey(shiftDays(end, 2)) };
  const showAll = selection.data?.showAll ?? true;
  const hidden = selection.data?.hidden ?? [];
  const events = useQuery({
    queryKey: ["calendar", project, session, queryRange, showAll ? [] : hidden], networkMode: "always", retry: false,
    queryFn: () => organizer.calendar(project || null, session || null, queryRange),
    enabled: filters.isSuccess && selection.isSuccess,
  });
  const byDay = useMemo(() => groupCalendarEvents(events.data ?? [], timeZone, { start: firstDate, end: lastDate }),
    [events.data, timeZone, firstDate, lastDate]);

  const readError = filters.error ?? selection.error ?? events.error;
  const visibleCount = courses.filter(({ id }) => showAll || !hidden.includes(id)).length;
  const title = view === "month" ? monthLabel.format(start) :
    view === "day" ? formatDate(selected, "full") :
    dateFormat === "local" ? `${(start.getUTCFullYear() === end.getUTCFullYear() ? shortDay : datedDay).format(start)} – ${datedDay.format(end)}` :
    `${formatDate(firstDate)} – ${formatDate(lastDate)}`;

  function move(step: number) {
    if (view === "month") {
      const first = monthStart(date, step);
      const days = shiftDays(monthStart(first, 1), -1).getUTCDate();
      setSelected(dateKey(shiftDays(first, Math.min(date.getUTCDate(), days) - 1)));
    } else {
      setSelected(dateKey(shiftDays(date, step * (view === "week" ? 7 : 1))));
    }
  }

  function openDay(day: string) {
    setSelected(day);
    updateSelection.mutate({ kind: "view", view: "day" });
  }

  function saveFilters(next: CalendarFilters) {
    const route = window.location.hash;
    updateSelection.mutate({ kind: "filters", ...next }, {
      onSuccess: (saved) => {
        if (window.location.hash !== route) return;
        const query = new URLSearchParams(params);
        if (saved.sessionId) query.set("session", saved.sessionId);
        else query.delete("session");
        if (saved.projectId) query.set("project", saved.projectId);
        else query.delete("project");
        if (query.toString() !== params.toString()) setParams(query);
      },
    });
  }

  async function exportCalendar() {
    setExporting(true);
    setError("");
    setMessage("");
    try {
      if (await organizer.export("ics", project || null, session || null)) setMessage("Calendrier exporté.");
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setExporting(false);
    }
  }

  return <>
    <PageHeading title="Accueil">
      <div className="hub-actions">
        <Link className="button" to="/aujourdhui/a-faire"><ListChecks size={15} aria-hidden="true" /> À faire</Link>
        <Link className="button" to="/aujourdhui/boite"><Inbox size={15} aria-hidden="true" /> Saisie rapide</Link>
      </div>
    </PageHeading>
    <section className="hub-panel calendar-panel" aria-labelledby="calendar-period">
      <div className="calendar-toolbar">
        <div className="hub-actions" role="group" aria-label="Vue du calendrier">
          {(Object.keys(viewLabels) as CalendarView[]).map((option) => <button key={option} type="button" className="button calendar-view"
            aria-pressed={selection.data ? view === option : undefined} disabled={savingSelection}
            onClick={() => { if (view !== option) updateSelection.mutate({ kind: "view", view: option }); }}>{viewLabels[option]}</button>)}
        </div>
        <button className="button" type="button" disabled={exporting || !filters.isSuccess || !selection.isSuccess || updateSelection.isPending}
          onClick={() => void exportCalendar()}><Download size={15} aria-hidden="true" /> Exporter .ics</button>
      </div>
      <div className="calendar-filters">
        <label className="project-field">Session
          <select value={session} disabled={savingSelection || !filters.isSuccess || exporting}
            onChange={(event) => saveFilters({ sessionId: event.target.value || null, projectId: null })}>
            <option value="">Toutes les sessions</option>
            {filters.data?.sessions.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label className="project-field">Projet
          <select value={project} disabled={savingSelection || !filters.isSuccess || exporting}
            onChange={(event) => saveFilters({ sessionId: session || null, projectId: event.target.value || null })}>
            <option value="">Tous les projets</option>
            {projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <details className="calendar-course-filter">
          <summary>Cours affichés {filters.isSuccess && selection.isSuccess && <small>{visibleCount}/{courses.length}</small>}</summary>
          <fieldset className="calendar-course-options" disabled={!filters.isSuccess || !selection.isSuccess || updateSelection.isPending || exporting}
            aria-label="Sélection des cours">
            <label>
              <input type="radio" name={modeName} checked={showAll}
                onChange={() => updateSelection.mutate({ kind: "mode", showAll: true })} /> Tous les cours
            </label>
            <label>
              <input type="radio" name={modeName} checked={!showAll}
                onChange={() => updateSelection.mutate({ kind: "mode", showAll: false })} /> Sélection personnalisée
            </label>
            {courses.length ? <ul>
              {courses.map((course) => <li key={course.id}>
                <input type="checkbox" checked={showAll || !hidden.includes(course.id)} aria-label={`Afficher ${course.name}`}
                  onChange={(event) => updateSelection.mutate({ kind: "course", courseId: course.id, visible: event.target.checked })} />
                <Link to={memberPath(course)}>{course.name}</Link>
              </li>)}
            </ul> : filters.isSuccess && <p className="quiet-text">Aucun cours dans cette sélection.</p>}
          </fieldset>
        </details>
      </div>
      {(error || updateSelection.error) && <p role="alert" className="error-text">{error || errorMessage(updateSelection.error)}</p>}
      {readError && <div className="read-error"><p role="alert">{errorMessage(readError)}</p>
        <button className="button" type="button" onClick={() => {
          if (filters.isError) void filters.refetch();
          if (selection.isError) void selection.refetch();
          if (events.isError) void events.refetch();
        }}>Réessayer</button></div>}
      {message && <p role="status">{message}</p>}
      <div className="hub-heading">
        <div>
          <h2 id="calendar-period">{title}</h2>
          <small className="quiet-text">{timeZone}</small>
        </div>
        <div className="hub-actions">
          <button className="button" type="button" aria-label="Période précédente" onClick={() => move(-1)}><ChevronLeft size={17} /></button>
          <button className="button" type="button" onClick={() => setSelected(null)}>Aujourd’hui</button>
          <button className="button" type="button" aria-label="Période suivante" onClick={() => move(1)}><ChevronRight size={17} /></button>
        </div>
      </div>
      {!readError && events.isPending && <p role="status" className="quiet-text">Chargement du calendrier…</p>}
      {selection.data && view === "month" && <CalendarMonth start={start} end={end} today={today} selected={selected}
        events={byDay} openDay={openDay} disabled={savingSelection} />}
      {selection.data && view !== "month" && <CalendarTimeline start={start} today={today} events={byDay}
        dayCount={view === "week" ? 7 : 1} nowMinute={nowInZone.minute} openDay={openDay} disabled={savingSelection} />}
      {view === "month" && events.isSuccess && <Agenda date={selected} events={byDay.get(selected) ?? []} />}
    </section>
  </>;
}
