import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, CalendarDays, Check, Flag, Inbox, ListChecks } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { errorMessage } from "../../api/registry";
import { deadlinePath, workspace, type Deadline } from "../../api/workspace";
import { PageHeading } from "../../ui/PageHeading";
import "./workspace.css";

const key = ["deadlines"];
const dateFormat = new Intl.DateTimeFormat("fr-CA", { weekday: "short", day: "numeric", month: "short" });
const titleDate = new Intl.DateTimeFormat("fr-CA", { dateStyle: "full" });

function localDate(value: Date) {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
}

export function Today() {
  const query = useQuery({ queryKey: key, queryFn: workspace.deadlines, networkMode: "always", retry: false });
  const now = new Date();
  const today = localDate(now);
  const sunday = new Date(now);
  sunday.setDate(now.getDate() + (7 - now.getDay()) % 7);
  const end = localDate(sunday);
  const deadlines = query.data ?? [];
  const groups = [
    { id: "late", title: "En retard", items: deadlines.filter((item) => item.due < today) },
    { id: "now", title: "Aujourd’hui", items: deadlines.filter((item) => item.due === today) },
    { id: "week", title: "Plus tard cette semaine", items: deadlines.filter((item) => item.due > today && item.due <= end) },
    { id: "later", title: "Échéances à venir", items: deadlines.filter((item) => item.due > end) },
  ];

  return <>
    <PageHeading title="Aujourd’hui" description={titleDate.format(now)}>
      <div className="hub-actions">
        <Link className="button" to="/aujourdhui/calendrier"><CalendarDays size={15} aria-hidden="true" /> Calendrier</Link>
        <Link className="button button-primary" to="/aujourdhui/boite"><Inbox size={15} aria-hidden="true" /> Saisie rapide</Link>
      </div>
    </PageHeading>
    {query.isPending && <p role="status" className="quiet-text">Chargement des échéances…</p>}
    {query.isError && <div className="read-error"><p role="alert">{errorMessage(query.error)}</p>
      <button className="button" onClick={() => void query.refetch()}>Réessayer</button></div>}
    {query.data?.length === 0 && <div className="empty-panel">
      <span className="empty-icon"><CalendarDays size={23} aria-hidden="true" /></span>
      <h2>Aucune échéance active</h2><p>Les tâches et jalons datés apparaîtront ici.</p>
    </div>}
    {groups.filter(({ items }) => items.length > 0).map(({ id, title, items }) => (
      <section className="hub-section" key={id} aria-labelledby={`deadline-${id}`}>
        <h2 id={`deadline-${id}`}>{title}</h2>
        <ul className="hub-list">{items.map((item) => <DeadlineRow key={`${item.kind}-${item.id}`} item={item} late={id === "late"} />)}</ul>
      </section>
    ))}
  </>;
}

function DeadlineRow({ item, late }: { item: Deadline; late: boolean }) {
  const cache = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [choice, setChoice] = useState(item.reminder?.toString() ?? "");
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const Icon = item.kind === "task" ? ListChecks : Flag;

  return <li className="hub-row">
    <Link className="hub-row-link" to={deadlinePath(item)}>
      <span className="project-icon"><Icon size={16} aria-hidden="true" /></span>
      <span className="hub-row-name"><strong>{item.title}</strong><small>{item.project}{item.inherited ? " · Date du jalon" : ""}{item.blockedBy > 0 ? ` · Bloqué par ${item.blockedBy} ${item.blockedBy === 1 ? "tâche" : "tâches"}` : ""}</small></span>
    </Link>
    <time className={late ? "deadline-late" : "quiet-text"} dateTime={item.due}>
      {dateFormat.format(new Date(`${item.due}T12:00:00`))}
    </time>
    <button className="button hub-icon-button" type="button" aria-expanded={editing}
      aria-label={`Rappel pour ${item.title}`} title="Rappel"
      onClick={() => { setChoice(item.reminder?.toString() ?? ""); setEditing(!editing); setError(""); }}>
      <Bell size={16} aria-hidden="true" />{item.reminder !== null && <Check size={12} aria-hidden="true" />}
    </button>
    {editing && <form className="reminder-form" onSubmit={async (event) => {
      event.preventDefault();
      setBusy(true); setError(""); setFeedback("");
      try {
        await workspace.reminder(item.kind, item.id, choice === "" ? null : Number(choice));
        await cache.invalidateQueries({ queryKey: key });
        setEditing(false);
        setFeedback(choice === "" ? "Rappel retiré." : "Rappel enregistré.");
      } catch (error) { setError(errorMessage(error)); } finally { setBusy(false); }
    }}>
      <label>Rappel à 9 h
        <select value={choice} disabled={busy} onChange={(event) => setChoice(event.target.value)}>
          <option value="">Aucun</option><option value="0">Le jour même</option>
          {[1, 2, 3, 7, 14, 30].map((days) => <option key={days} value={days}>{days} {days === 1 ? "jour" : "jours"} avant</option>)}
        </select>
      </label>
      <button className="button" disabled={busy}>Enregistrer</button>
      {error && <p role="alert" className="error-text">{error}</p>}
    </form>}
    {feedback && <p role="status" className="hub-feedback quiet-text">{feedback}</p>}
  </li>;
}
