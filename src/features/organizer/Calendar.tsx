import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { organizer } from "../../api/organizer";
import { errorMessage } from "../../api/registry";
import { deadlinePath, workspace } from "../../api/workspace";
import { PageHeading } from "../../ui/PageHeading";
import { BackLink } from "../projects/ProjectNavigation";

const monthLabel = new Intl.DateTimeFormat("fr-CA", { month: "long", year: "numeric", timeZone: "UTC" });
const dayLabel = new Intl.DateTimeFormat("fr-CA", { dateStyle: "full", timeZone: "UTC" });
const dateKey = (date: Date) => date.toISOString().slice(0, 10);

export function Calendar() {
  const [params, setParams] = useSearchParams();
  const now = new Date();
  const today = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  const [month, setMonth] = useState(() => new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)));
  const [selected, setSelected] = useState(() => dateKey(today));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const filters = useQuery({ queryKey: ["sessions"], queryFn: workspace.sessions, networkMode: "always", retry: false });
  const sessionParam = params.get("session");
  const session = filters.data?.sessions.find(({ id }) => id === sessionParam)?.id ?? "";
  const projects = filters.data?.members.filter((member) => member.kind === "project" && (!session || member.sessionId === session)) ?? [];
  const project = projects.find(({ id }) => id === params.get("project"))?.id ?? "";
  const events = useQuery({
    queryKey: ["calendar", project, session], networkMode: "always", retry: false,
    queryFn: () => organizer.calendar(project || null, session || null),
    enabled: filters.isSuccess,
  });
  const days = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0)).getUTCDate();
  const offset = (month.getUTCDay() + 6) % 7;
  const visible = Array.from({ length: offset + days }, (_, index) => index < offset ? null :
    new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), index - offset + 1)));
  const agenda = events.data?.filter((event) => event.due === selected) ?? [];
  function changeMonth(step: number) {
    const next = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + step, 1));
    setMonth(next);
    setSelected(dateKey(next));
  }
  return <>
    <BackLink to="/aujourdhui" label="Aujourd’hui" />
    <PageHeading title="Calendrier">
      <button className="button" type="button" disabled={busy || !filters.isSuccess} onClick={async () => {
        setBusy(true); setError(""); setMessage("");
        try { if (await organizer.export("ics", project || null, session || null)) setMessage("Calendrier exporté."); }
        catch (failure) { setError(errorMessage(failure)); } finally { setBusy(false); }
      }}><Download size={15} aria-hidden="true" /> Exporter .ics</button>
    </PageHeading>
    <div className="organizer-fields calendar-filters">
      <label className="project-field">Session
        <select value={session} onChange={(event) => setParams(event.target.value ? { session: event.target.value } : {})}>
          <option value="">Toutes les sessions</option>
          {filters.data?.sessions.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      <label className="project-field">Projet
        <select value={project} onChange={(event) => setParams((current) => {
          const next = new URLSearchParams(current);
          if (event.target.value) next.set("project", event.target.value);
          else next.delete("project");
          return next;
        })}>
          <option value="">Tous les projets</option>
          {projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
    </div>
    {error && <p role="alert" className="error-text">{error}</p>}
    {(events.isError || filters.isError) && <p role="alert" className="error-text">{errorMessage(events.error ?? filters.error)}</p>}
    {message && <p role="status">{message}</p>}
    <section className="hub-panel calendar-panel" aria-labelledby="calendar-month">
      <div className="hub-heading">
        <h2 id="calendar-month">{monthLabel.format(month)}</h2>
        <div className="hub-actions">
          <button className="button" type="button" aria-label="Mois précédent" onClick={() => changeMonth(-1)}><ChevronLeft size={17} /></button>
          <button className="button" type="button" onClick={() => {
            setMonth(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)));
            setSelected(dateKey(today));
          }}>Aujourd’hui</button>
          <button className="button" type="button" aria-label="Mois suivant" onClick={() => changeMonth(1)}><ChevronRight size={17} /></button>
        </div>
      </div>
      <div className="calendar-grid">
        {["Lun.", "Mar.", "Mer.", "Jeu.", "Ven.", "Sam.", "Dim."].map((label) => <span className="quiet-text" key={label}>{label}</span>)}
        {visible.map((day, index) => {
          if (!day) return <span key={index} />;
          const key = dateKey(day);
          const count = events.data?.filter((event) => event.due === key).length ?? 0;
          return <button className="calendar-day" type="button" key={key} aria-pressed={key === selected}
            aria-current={key === dateKey(today) ? "date" : undefined}
            aria-label={`${dayLabel.format(day)}, ${count} ${count === 1 ? "échéance" : "échéances"}`}
            onClick={() => setSelected(key)}>
            {day.getUTCDate()}{count > 0 && <small>{count}</small>}
          </button>;
        })}
      </div>
    </section>
    <section className="hub-section calendar-agenda" aria-labelledby="calendar-day">
      <h2 id="calendar-day">{dayLabel.format(new Date(`${selected}T12:00:00Z`))}</h2>
      {filters.isError || events.isError ? null : events.isPending ? <p role="status">Chargement…</p> : agenda.length ? <ul className="hub-list">
        {agenda.map((event) => <li className="hub-row" key={event.id}>
          <Link className="hub-row-name" to={deadlinePath(event)}><strong>{event.title}</strong>
            <small>{event.project} · {event.kind === "task" ? "Tâche" : "Jalon"}</small></Link>
        </li>)}
      </ul> : <p className="quiet-text">Aucune échéance à cette date.</p>}
    </section>
  </>;
}
