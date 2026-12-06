import { useDateTime } from "../appearance/dateTime";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore, ArrowRightLeft, BookOpen, CalendarDays, ChevronRight, Folder, Inbox, Layers2, Pencil, Plus } from "lucide-react";
import { useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { fullPercent } from "../../api/grades";
import { organizer, type CourseReport } from "../../api/organizer";
import { errorMessage } from "../../api/registry";
import { deadlinePath, memberPath, workspace, type Member, type Session } from "../../api/workspace";
import { PageHeading } from "../../ui/PageHeading";
import { SessionExport } from "../organizer/SessionExport";
import "./workspace.css";
import "./sessions.css";

const sessionKey = ["sessions"];
const unassigned = "sans-session";
const memberKey = ({ kind, id }: Member) => `${kind}:${id}`;
const percentage = new Intl.NumberFormat("fr-CA", { style: "percent", maximumFractionDigits: 2 });

export function Sessions() {
  const cache = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [editing, setEditing] = useState<"create" | Session | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const changing = useRef(false);
  const query = useQuery({ queryKey: sessionKey, queryFn: workspace.sessions, networkMode: "always", retry: false });
  const data = query.data;
  const active = data?.sessions.filter(({ archived }) => !archived) ?? [];
  const archived = data?.sessions.filter(({ archived }) => archived) ?? [];
  const requested = params.get("session");
  const defaultSession = active.find(({ id }) => data?.members.some(({ sessionId }) => sessionId === id)) ?? active[0];
  const session = requested === unassigned ? undefined : data?.sessions.find(({ id }) => id === requested) ?? defaultSession;
  const current = session?.id ?? unassigned;
  const members = data?.members.filter(({ sessionId }) => sessionId === (session?.id ?? null)) ?? [];

  async function change<T>(operation: () => Promise<T>, onSuccess?: (result: T) => void) {
    if (changing.current) return;
    changing.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await operation();
      await Promise.all([
        cache.invalidateQueries({ queryKey: sessionKey }),
        cache.invalidateQueries({ queryKey: ["deadlines"] }),
        cache.invalidateQueries({ queryKey: ["calendar"] }),
        cache.invalidateQueries({ queryKey: ["session-report"] }),
      ]);
      onSuccess?.(result);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      changing.current = false;
      setBusy(false);
    }
  }

  const choose = (id: string) => { setEditing(null); setError(""); setParams({ session: id }); };
  function sessionLink(item: Session) {
    const count = data?.members.filter(({ sessionId }) => sessionId === item.id).length ?? 0;
    const Icon = item.archived ? Archive : Layers2;
    return <li key={item.id}><button className="session-nav-item" type="button" disabled={busy}
      aria-pressed={current === item.id} onClick={() => choose(item.id)}>
      <Icon size={16} aria-hidden="true" /><span>{item.name}</span>
      <small aria-label={`${count} élément${count === 1 ? "" : "s"}`}>{count}</small>
    </button></li>;
  }

  return <>
    <PageHeading title="Sessions" description="Retrouve tes cours, tes projets et leurs échéances par session.">
      <button type="button" className="button button-primary" disabled={busy || editing === "create"}
        onClick={() => { setError(""); setEditing("create"); }}>
        <Plus size={16} aria-hidden="true" /> Nouvelle session
      </button>
    </PageHeading>
    {editing && <SessionForm key={editing === "create" ? "new" : editing.id} session={editing === "create" ? undefined : editing}
      busy={busy} onCancel={() => { setEditing(null); setError(""); }} onSave={(name) => {
        const original = editing === "create" ? null : editing;
        return change(() => workspace.saveSession(original?.id ?? null, name, original?.archived ?? false), choose);
      }} />}
    {error && <p role="alert" className="error-text">{error}</p>}
    {query.isPending && <p role="status" className="quiet-text">Chargement des sessions…</p>}
    {query.isError && <div className="read-error"><p role="alert">{errorMessage(query.error)}</p>
      <button type="button" className="button" onClick={() => void query.refetch()}>Réessayer</button></div>}
    {data && <div className="sessions-layout">
      <nav className="sessions-nav" aria-label="Choisir une session">
        {active.length > 0 && <div><h2>Actives</h2><ul>{active.map(sessionLink)}</ul></div>}
        {archived.length > 0 && <div><h2>Archives</h2><ul>{archived.map(sessionLink)}</ul></div>}
        <button type="button" className="session-nav-item" aria-pressed={current === unassigned}
          disabled={busy} onClick={() => choose(unassigned)}>
          <Inbox size={16} aria-hidden="true" /><span>Sans session</span>
          <small aria-label={`${data.members.filter(({ sessionId }) => sessionId === null).length} éléments`}>
            {data.members.filter(({ sessionId }) => sessionId === null).length}
          </small>
        </button>
      </nav>
      <SessionOverview key={current} session={session} sessions={data.sessions} members={members} allMembers={data.members}
        busy={busy} onRename={() => { if (session) { setError(""); setEditing(session); } }}
        onArchive={() => { if (session) void change(() => workspace.saveSession(session.id, session.name, !session.archived),
          choose); }}
        onAssign={(member, destination, onSuccess) => change(() => workspace.assign(member.kind, member.id, destination), onSuccess)} />
    </div>}
  </>;
}

function SessionForm({ session, busy, onCancel, onSave }: {
  session?: Session; busy: boolean; onCancel: () => void; onSave: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState(session?.name ?? "");
  return <form className="session-form" onSubmit={(event) => { event.preventDefault(); void onSave(name); }}>
    <label className="project-field">{session ? "Nouveau nom" : "Nom de la session"}
      <input autoFocus required maxLength={120} value={name} placeholder="Hiver 2027" disabled={busy}
        onChange={(event) => setName(event.target.value)} />
    </label>
    <button type="button" className="button" disabled={busy} onClick={onCancel}>Annuler</button>
    <button type="submit" className="button button-primary" disabled={busy || !name.trim()}>{session ? "Enregistrer" : "Créer la session"}</button>
  </form>;
}

function SessionOverview({ session, sessions, members, allMembers, busy, onAssign, onRename, onArchive }: {
  session?: Session; sessions: Session[]; members: Member[]; allMembers: Member[]; busy: boolean;
  onAssign: (member: Member, destination: string | null, onSuccess: () => void) => Promise<void>;
  onRename: () => void; onArchive: () => void;
}) {
  const courses = members.filter(({ kind }) => kind === "course");
  const projects = members.filter(({ kind }) => kind === "project");
  const destinations = sessions.filter(({ id, archived }) => id !== session?.id && !archived);
  const available = session ? allMembers.filter(({ sessionId }) => sessionId !== session.id) : [];
  const [adding, setAdding] = useState(false);
  const [itemKey, setItemKey] = useState("");
  const [moving, setMoving] = useState<Member | null>(null);
  const [destination, setDestination] = useState("");
  const [notice, setNotice] = useState("");
  const report = useQuery({
    queryKey: ["session-report", session?.id],
    queryFn: session && courses.length ? () => organizer.report(session.id) : skipToken,
    networkMode: "always", retry: false,
  });
  const results = new Map(report.data?.map((course) => [course.id, course]));
  const selectedItem = available.find((item) => memberKey(item) === itemKey);
  const archiveLabel = session?.archived ? "Réactiver" : "Archiver";
  const ArchiveIcon = session?.archived ? ArchiveRestore : Archive;

  function startMove(member: Member) {
    setAdding(false);
    setNotice("");
    setDestination("");
    setMoving(member);
  }

  return <div className="session-overview">
    <header className="session-toolbar">
      <div>
        <h2>{session?.name ?? "Sans session"}</h2>
        {session?.archived && <p className="quiet-text">Session archivée · échéances masquées dans Aujourd’hui</p>}
      </div>
      {session && <div className="hub-actions">
        <button className="button session-icon" type="button" disabled={busy} onClick={onRename}
          title="Renommer la session" aria-label="Renommer la session"><Pencil size={16} aria-hidden="true" /></button>
        <button className="button" type="button" disabled={busy} onClick={onArchive}
          aria-label={`${archiveLabel} la session`}><ArchiveIcon size={16} aria-hidden="true" /> {archiveLabel}</button>
        {available.length > 0 && <button type="button" className="button button-primary"
          aria-expanded={adding} disabled={busy} onClick={() => {
            setMoving(null); setNotice(""); setItemKey(""); setAdding(!adding);
          }}><Plus size={16} aria-hidden="true" /> Ajouter un élément</button>}
      </div>}
    </header>
    {adding && session && <form className="session-form" onSubmit={(event) => {
      event.preventDefault();
      if (selectedItem) void onAssign(selectedItem, session.id, () => {
        setAdding(false); setNotice(`« ${selectedItem.name} » a été ajouté à la session.`);
      });
    }}>
      <label className="project-field">Cours ou projet à ajouter
        <select autoFocus required value={itemKey} disabled={busy} onChange={(event) => setItemKey(event.target.value)}>
          <option value="">Choisir un élément</option>
          {[null, ...sessions.map(({ id }) => id)].map((id) => {
            const group = available.filter(({ sessionId }) => sessionId === id);
            const label = sessions.find((item) => item.id === id)?.name ?? "Sans session";
            return group.length > 0 && <optgroup label={label} key={id ?? unassigned}>
              {group.map((item) => <option key={memberKey(item)} value={memberKey(item)}>
                {item.name} · {item.kind === "course" ? "Cours" : "Projet"}
              </option>)}
            </optgroup>;
          })}
        </select>
      </label>
      <button type="button" className="button" disabled={busy} onClick={() => setAdding(false)}>Annuler</button>
      <button type="submit" className="button button-primary" disabled={busy || !selectedItem}>
        {selectedItem?.sessionId ? "Déplacer ici" : "Ajouter"}
      </button>
    </form>}
    {notice && <p className="session-notice quiet-text" role="status">{notice}</p>}
    {!session && <p className="session-empty quiet-text">
      {members.length ? (destinations.length ? "Utilise Déplacer pour rattacher un cours ou un projet à une session." :
        "Crée ou réactive une session pour y rattacher tes cours et projets.") :
        allMembers.length ? "Tous tes cours et projets sont déjà rattachés à une session." : "Tes cours et projets sans session apparaîtront ici."}
    </p>}
    {courses.length > 0 || session ? <section className="session-panel" aria-labelledby="session-courses">
      <header>
        <h3 id="session-courses"><BookOpen size={17} aria-hidden="true" /> Cours</h3>
        {session && courses.length > 0 && <SessionExport session={session.id} />}
      </header>
      {courses.length === 0 && <p className="session-empty quiet-text">Aucun cours dans cette session.</p>}
      {report.isLoading && <p className="session-empty quiet-text" role="status">Chargement des résultats…</p>}
      {report.isError && <div className="session-empty"><p className="error-text" role="alert">{errorMessage(report.error)}</p>
        <button type="button" className="button" onClick={() => void report.refetch()}>Réessayer les résultats</button></div>}
      {renderMembers(courses)}
    </section> : null}
    <div className="session-panels">
      {(projects.length > 0 || session) && <section className="session-panel" aria-labelledby="session-projects">
        <header><h3 id="session-projects"><Folder size={17} aria-hidden="true" /> Projets</h3></header>
        {projects.length === 0 && <p className="session-empty quiet-text">Aucun projet dans cette session.</p>}
        {renderMembers(projects)}
      </section>}
      {session && !session.archived && projects.length > 0 && <SessionDeadlines session={session.id} projects={projects} />}
    </div>
  </div>;

  function renderMembers(items: Member[]) {
    if (items.length === 0) return null;
    return <ul className="session-members">{items.map((member) => {
      const isMoving = moving && memberKey(moving) === memberKey(member);
      const result = member.kind === "course" ? results.get(member.id) : undefined;
      return <li key={memberKey(member)} className="session-member">
        <div className="session-member-row">
          <Link className="session-member-link" to={memberPath(member)}>
            <strong>{member.name}</strong><ChevronRight size={15} aria-hidden="true" />
          </Link>
          {result && <CourseResult course={result} />}
          {(session || destinations.length > 0) && <button type="button" className="button session-move" disabled={busy}
            title="Déplacer" aria-label={`Déplacer ${member.name}`} aria-expanded={Boolean(isMoving)}
            onClick={() => isMoving ? setMoving(null) : startMove(member)}>
            <ArrowRightLeft size={15} aria-hidden="true" /> Déplacer
          </button>}
        </div>
        {isMoving && <form className="session-form session-move-form" onSubmit={(event) => {
          event.preventDefault();
          if (destination) void onAssign(member, destination === unassigned ? null : destination, () => {
            setMoving(null);
            const name = destinations.find(({ id }) => id === destination)?.name;
            setNotice(name ? `« ${member.name} » a été déplacé vers « ${name} ».` : `« ${member.name} » est maintenant sans session.`);
          });
        }}>
          <label className="project-field">Déplacer vers
            <select autoFocus required disabled={busy} value={destination} onChange={(event) => setDestination(event.target.value)}>
              <option value="">Choisir une destination</option>
              {destinations.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              {session && <option value={unassigned}>Sans session</option>}
            </select>
          </label>
          <button type="button" className="button" disabled={busy} onClick={() => setMoving(null)}>Annuler</button>
          <button type="submit" className="button button-primary" disabled={busy || !destination}>Déplacer</button>
        </form>}
      </li>;
    })}</ul>;
  }
}

function CourseResult({ course }: { course: CourseReport }) {
  const completed = course.assessed === fullPercent;
  return <div className="session-result">
    <strong>{course.assessed ? percentage.format(course.weighted / (course.assessed * fullPercent)) : "En attente"}</strong>
    <small>{completed ? `${course.letter ? `${course.letter} · ` : ""}${course.result}` :
      `${course.assessed > 0 ? "Moyenne provisoire · " : ""}${percentage.format(course.assessed / fullPercent)} de la pondération notée`}</small>
  </div>;
}

function SessionDeadlines({ session, projects }: { session: string; projects: Member[] }) {
  const query = useQuery({ queryKey: ["deadlines"], queryFn: workspace.deadlines, networkMode: "always", retry: false });
  const projectIds = new Set(projects.map(({ id }) => id));
  const items = query.data?.filter(({ projectId }) => projectIds.has(projectId)).slice(0, 3) ?? [];
  const { dateInZone, formatDate } = useDateTime();
  const today = dateInZone(new Date());
  return <section className="session-panel" aria-labelledby="session-deadlines">
    <header><h3 id="session-deadlines"><CalendarDays size={17} aria-hidden="true" /> Échéances</h3>
      <Link className="session-calendar-link" to={`/aujourdhui?session=${session}`}>Calendrier <ChevronRight size={14} aria-hidden="true" /></Link>
    </header>
    {query.isPending && <p className="session-empty quiet-text" role="status">Chargement des échéances…</p>}
    {query.isError && <div className="session-empty"><p role="alert" className="error-text">{errorMessage(query.error)}</p>
      <button type="button" className="button" onClick={() => void query.refetch()}>Réessayer</button></div>}
    {query.isSuccess && (items.length ? <ul className="session-members">
      {items.map((item) => <li className="session-member" key={`${item.kind}:${item.id}`}>
        <Link className="session-deadline" to={deadlinePath(item)}>
          <span><strong>{item.title}</strong><small>{item.project}</small></span>
          <time dateTime={item.due} data-late={item.due < today}>
            {formatDate(item.due)}
          </time>
        </Link>
      </li>)}
    </ul> : <p className="session-empty quiet-text">Aucune échéance ouverte pour ces projets.</p>)}
  </section>;
}
