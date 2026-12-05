import { ExternalLink, Folder, Pencil } from "lucide-react";
import { useCallback, useState } from "react";
import { Link, Outlet, useMatch, useNavigate, useOutletContext, useParams } from "react-router-dom";
import { errorMessage, registry, RegistryError, type Project } from "../../api/registry";
import { TrashButton } from "../organizer/Actions";
import { ItemHistory } from "../organizer/History";
import { PageHeading } from "../../ui/PageHeading";
import { BackLink, ProjectNavigation } from "./ProjectNavigation";
import { ProjectForm } from "./ProjectForm";
import { useRegistryRead } from "./useRegistryRead";

export function NewProject() {
  const navigate = useNavigate();
  return (
    <>
      <BackLink to="/projets" label="Tous les projets" />
      <PageHeading title="Nouveau projet" description="Ajoute un projet au registre local." />
      <ProjectForm
        cancelTo="/projets"
        onSave={async (input) => {
          const project = await registry.create(input);
          navigate(`/projets/${project.id}`, { replace: true });
        }}
      />
    </>
  );
}

export function ProjectPage({ edit = false }: { edit?: boolean }) {
  const { id = "" } = useParams();
  return <ProjectLoader key={`${id}:${edit}`} id={id} edit={edit} />;
}

function ProjectLoader({ id, edit }: { id: string; edit: boolean }) {
  const navigate = useNavigate();
  const read = useCallback(() => registry.get(id), [id]);
  const { state, retry } = useRegistryRead(read);
  const isOverview = Boolean(useMatch("/projets/:id"));
  const detailPath = `/projets/${id}`;

  if (state.status === "loading") {
    return <><PageHeading title="Projet" /><p className="quiet-text" role="status">Chargement du projet…</p></>;
  }
  if (state.status === "error") {
    const missing = state.error instanceof RegistryError && state.error.code === "not_found";
    return (
      <>
        <BackLink to="/projets" label="Tous les projets" />
        <PageHeading title={missing ? "Projet introuvable" : "Projet"} />
        <div className="read-error">
          <p role="alert">{missing ? "Ce projet n’est pas dans le registre local." : errorMessage(state.error)}</p>
          {!missing && <button className="button" type="button" onClick={retry}>Réessayer</button>}
        </div>
      </>
    );
  }

  if (edit) {
    return (
      <div data-project-accent={state.value.accent ?? undefined}>
        <BackLink to={detailPath} label="Retour au projet" />
        <PageHeading title="Modifier le projet" description={state.value.name} />
        <ProjectForm
          project={state.value}
          cancelTo={detailPath}
          onSave={async (input) => {
            await registry.update(id, input);
            navigate(detailPath, { replace: true });
          }}
        />
      </div>
    );
  }

  const project = state.value;
  return (
    <div data-project-accent={project.accent ?? undefined}>
      <BackLink to="/projets" label="Tous les projets" />
      <div className="project-identity">
        <span className="project-icon"><Folder size={19} aria-hidden="true" /></span>
        <PageHeading title={project.name} headingId={isOverview ? "page-title" : "project-title"}>
          {isOverview && (
            <div className="hub-actions">
              <Link className="button" to={detailPath + "/modifier"}><Pencil size={15} aria-hidden="true" /> Modifier</Link>
              <TrashButton kind="project" id={project.id} returnTo="/projets" />
            </div>
          )}
        </PageHeading>
      </div>
      <ProjectNavigation projectId={project.id} />
      <Outlet context={project} />
    </div>
  );
}

export function ProjectOverview() {
  const project = useOutletContext<Project>();
  const [openError, setOpenError] = useState("");
  const [opening, setOpening] = useState(false);

  async function openRepository() {
    setOpenError("");
    setOpening(true);
    try {
      await registry.openRepository(project.id);
    } catch (error) {
      setOpenError(errorMessage(error));
    } finally {
      setOpening(false);
    }
  }

  return (
    <>
    <dl className="project-details">
      <div>
        <dt>Description</dt>
        <dd className="project-description">{project.description || "Aucune description."}</dd>
      </div>
      <div>
        <dt>Lien du dépôt</dt>
        <dd>{project.repositoryUrl ? (
          <button className="repository-link" type="button" disabled={opening} onClick={() => void openRepository()}>
            <span>{project.repositoryUrl}</span>
            <ExternalLink size={15} aria-hidden="true" />
          </button>
        ) : "Aucun dépôt lié."}</dd>
        {openError && <p className="error-text" role="alert">{openError}</p>}
      </div>
    </dl>
    <ItemHistory kind="project" id={project.id} />
    </>
  );
}
