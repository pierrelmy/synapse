import { ArrowRight, Folder, FolderOpen, Plus } from "lucide-react";
import { Link } from "react-router-dom";
import { errorMessage, registry } from "../../api/registry";
import { PageHeading } from "../../ui/PageHeading";
import { useRegistryRead } from "./useRegistryRead";
import "./projects.css";

export function Projects() {
  const { state, retry } = useRegistryRead(registry.list);

  return (
    <>
      <PageHeading title="Projets">
        <Link className="button button-primary" to="/projets/nouveau">
          <Plus size={16} aria-hidden="true" /> Nouveau projet
        </Link>
      </PageHeading>
      {state.status === "loading" && <p role="status" className="quiet-text">Chargement des projets…</p>}
      {state.status === "error" && (
        <div className="read-error">
          <p role="alert">{errorMessage(state.error)}</p>
          <button className="button" type="button" onClick={retry}>Réessayer</button>
        </div>
      )}
      {state.status === "ready" && (state.value.length ? (
        <ul className="project-list" aria-label="Projets enregistrés">
          {state.value.map((project) => (
            <li key={project.id}>
              <Link to={project.id} className="project-row" data-project-accent={project.accent ?? undefined}>
                <span className="project-icon"><Folder size={19} aria-hidden="true" /></span>
                <div className="project-row-text">
                  <strong>{project.name}</strong>
                  {project.description && <p>{project.description}</p>}
                </div>
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <section className="empty-panel" aria-labelledby="empty-title">
          <div className="empty-icon" aria-hidden="true"><FolderOpen size={28} strokeWidth={1.6} /></div>
          <h2 id="empty-title">Aucun projet</h2>
          <p>Crée ton premier projet pour commencer à l’organiser.</p>
        </section>
      ))}
    </>
  );
}
