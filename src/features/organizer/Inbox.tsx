import { useDateTime } from "../appearance/dateTime";
import { DateField } from "../../ui/DateTimeInput";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { organizer, type Capture, type CaptureKind } from "../../api/organizer";
import { errorMessage, registry, type Project } from "../../api/registry";
import { BackLink } from "../projects/ProjectNavigation";
import { PageHeading } from "../../ui/PageHeading";
import { announceUndo, useRegistryRefresh } from "./Actions";
import "./organizer.css";

export function Inbox() {
  const cache = useQueryClient();
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<CaptureKind>("task");
  const [due, setDue] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const query = useQuery({ queryKey: ["inbox"], queryFn: organizer.inbox, networkMode: "always", retry: false });
  const projects = useQuery({ queryKey: ["inbox-projects"], queryFn: registry.list, networkMode: "always", retry: false });

  async function capture(event: FormEvent) {
    event.preventDefault();
    setSaving(true); setError("");
    try {
      await organizer.capture(kind, title, due || null);
      setTitle(""); setDue("");
      await cache.invalidateQueries({ queryKey: ["inbox"] });
    } catch (failure) { setError(errorMessage(failure)); } finally { setSaving(false); }
  }

  return <>
    <BackLink to="/aujourdhui" label="Accueil" />
    <PageHeading title="Boîte de réception" description="Capture une tâche ou une idée, puis range-la dans un projet." />
    <form className="project-form hub-form" onSubmit={(event) => void capture(event)}>
      <label className="project-field">Titre
        <input autoFocus required maxLength={160} value={title} onChange={(event) => setTitle(event.target.value)} />
      </label>
      <div className="organizer-fields">
        <label className="project-field">Type
          <select value={kind} onChange={(event) => setKind(event.target.value === "idea" ? "idea" : "task")}>
            <option value="task">Tâche</option><option value="idea">Idée</option>
          </select>
        </label>
        <DateField label="Échéance facultative" value={due} onChange={setDue} />
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="form-actions"><button className="button button-primary" disabled={saving}>Capturer</button></div>
    </form>
    {query.isError && <p role="alert" className="error-text">{errorMessage(query.error)}</p>}
    {projects.isError && <p role="alert" className="error-text">{errorMessage(projects.error)}</p>}
    {query.isPending && <p role="status">Chargement…</p>}
    {query.data?.length === 0 && <p className="quiet-text">La boîte de réception est vide.</p>}
    {query.data?.length ? <ul className="hub-list">
      {query.data.map((item) => <CaptureRow key={item.id} item={item} projects={projects.data ?? []} />)}
    </ul> : null}
  </>;
}

function CaptureRow({ item, projects }: { item: Capture; projects: Project[] }) {
  const { formatDate } = useDateTime();
  const refresh = useRegistryRefresh();
  const [project, setProject] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const navigate = useNavigate();

  return <li className="hub-row capture-row">
    <span className="hub-row-name"><strong>{item.title}</strong><small>{item.kind === "task" ? "Tâche" : "Idée"}{item.due ? ` · ${formatDate(item.due)}` : ""}</small></span>
    <form className="hub-actions" onSubmit={async (event) => {
      event.preventDefault();
      setError(""); setBusy(true);
      try {
        const moved = await organizer.fileCapture(item.id, project);
        await refresh();
        if (moved) navigate(moved);
      } catch (failure) { setError(errorMessage(failure)); } finally { setBusy(false); }
    }}>
      <label className="project-field">Projet
        <select required value={project} onChange={(event) => setProject(event.target.value)}>
          <option value="">Choisir…</option>
          {projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      <button type="submit" className="button" disabled={!project || busy}>Ranger</button>
      <button type="button" className="button" disabled={busy} onClick={async () => {
        setError(""); setBusy(true);
        try {
          await organizer.fileCapture(item.id, null);
          announceUndo("Retiré de la boîte de réception.", async () => {
            await organizer.capture(item.kind, item.title, item.due);
            await refresh();
          });
          await refresh();
        } catch (failure) { setError(errorMessage(failure)); } finally { setBusy(false); }
      }}>Retirer</button>
    </form>
    {error && <p role="alert" className="error-text">{error}</p>}
  </li>;
}
