import { Box, FileText, NotebookPen, Paperclip, Pencil, Plus } from "lucide-react";
import { useCallback, useState, type FormEvent } from "react";
import Markdown from "react-markdown";
import { Link, useLocation, useNavigate, useOutletContext, useParams, useSearchParams } from "react-router-dom";
import { documents, type DocumentInput, type ProjectDocument } from "../../api/documents";
import { errorMessage, RegistryError, type Project } from "../../api/registry";
import { TrashButton } from "../organizer/Actions";
import { ItemHistory } from "../organizer/History";
import { PageHeading } from "../../ui/PageHeading";
import { BackLink } from "../projects/ProjectNavigation";
import { useRegistryRead } from "../projects/useRegistryRead";
import { MarkdownCodeBlock } from "./MermaidDiagram";
import { AttachmentPreview } from "./preview/AttachmentPreview";
import "./documents.css";

const documentsPath = (projectId: string) => `/projets/${projectId}/documents`;
const markdownComponents = { pre: MarkdownCodeBlock };

function ReadError({ error, retry }: { error: unknown; retry: () => void }) {
  const missing = error instanceof RegistryError && ["not_found", "document_missing"].includes(error.code);
  return (
    <div className="read-error">
      <p role="alert">{errorMessage(error)}</p>
      {!missing && <button className="button" type="button" onClick={retry}>Réessayer</button>}
    </div>
  );
}

function useDocumentLocation() {
  const project = useOutletContext<Project>();
  const { search } = useLocation();
  return { project, base: documentsPath(project.id), search };
}

function Tags({ tags }: { tags: string[] }) {
  return tags.length > 0 && (
    <ul className="document-tags" aria-label="Tags">
      {tags.map((tag) => <li key={tag}>{tag}</li>)}
    </ul>
  );
}

export function DocumentsList() {
  const { project, base, search } = useDocumentLocation();
  const [parameters, setParameters] = useSearchParams();
  const navigate = useNavigate();
  const read = useCallback(() => documents.list(project.id), [project.id]);
  const { state, retry } = useRegistryRead(read);
  const [pending, setPending] = useState(false);
  const [importError, setImportError] = useState("");
  const items = state.status === "ready" ? state.value : [];
  const tags = [...new Set(items.flatMap((document) => document.tags))]
    .sort((first, second) => first.localeCompare(second, "fr"));
  const tag = parameters.get("tag") ?? "";
  const filtered = tag ? items.filter((document) => document.tags.includes(tag)) : items;

  async function importFile(model = false) {
    setPending(true);
    setImportError("");
    try {
      const document = await (model ? documents.importModel(project.id) : documents.import(project.id));
      if (document) navigate(`${base}/${document.id}${search}`);
    } catch (error) {
      setImportError(errorMessage(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <PageHeading level={2} title="Documents">
        <div className="document-actions">
          <button className="button" type="button" disabled={pending} onClick={() => void importFile()}>
            <Paperclip size={16} aria-hidden="true" /> Joindre un fichier
          </button>
          <button className="button" type="button" disabled={pending} onClick={() => void importFile(true)}
            title="Sélectionner un modèle et ses textures ou autres fichiers associés">
            <Box size={16} aria-hidden="true" /> Joindre un modèle 3D
          </button>
          <Link className="button button-primary" to={`${base}/nouveau${search}`}>
            <Plus size={16} aria-hidden="true" /> Nouvelle note
          </Link>
        </div>
      </PageHeading>
      {pending && <p className="quiet-text" role="status">Import en cours…</p>}
      {importError && <p className="error-text" role="alert">{importError}</p>}
      {state.status === "error" && <ReadError error={state.error} retry={retry} />}
      {state.status === "loading" && <p className="quiet-text" role="status">Chargement des documents…</p>}
      {state.status === "ready" && (
        <>
          {(tags.length > 0 || tag) && (
            <div className="document-filter">
              <label htmlFor="document-tag">Filtrer par tag</label>
              <select id="document-tag" value={tag} onChange={(event) =>
                setParameters(event.target.value ? { tag: event.target.value } : {}, { replace: true })}>
                <option value="">Tous les tags</option>
                {tag && !tags.includes(tag) && <option value={tag}>{tag}</option>}
                {tags.map((item) => <option value={item} key={item}>{item}</option>)}
              </select>
            </div>
          )}
          {filtered.length ? (
            <ul className="project-list" aria-label="Documents enregistrés">
              {filtered.map((document) => (
                <li key={document.id}>
                  <div className="document-row">
                    <Link className="project-row" to={`${base}/${document.id}${search}`}>
                      <span className="project-icon">
                        {document.originalName ? <FileText size={18} aria-hidden="true" /> : <NotebookPen size={18} aria-hidden="true" />}
                      </span>
                      <div className="project-row-text">
                        <strong>{document.title}</strong>
                        <p>{document.originalName ?? "Note Markdown"}</p>
                      </div>
                    </Link>
                    <Tags tags={document.tags} />
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <section className="empty-panel" aria-labelledby="empty-documents">
              <div className="empty-icon"><FileText size={25} aria-hidden="true" /></div>
              <h2 id="empty-documents">{tag ? "Aucun document pour ce tag" : "Aucun document"}</h2>
              <p>{tag ? "Choisis un autre tag pour retrouver tes documents." : "Crée une note ou joins un fichier à ce projet."}</p>
            </section>
          )}
        </>
      )}
    </>
  );
}

export function DocumentPage({ edit = false }: { edit?: boolean }) {
  const { documentId = "" } = useParams();
  return <LoadedDocument key={`${documentId}:${edit}`} id={documentId} edit={edit} />;
}

function LoadedDocument({ id, edit }: { id: string; edit: boolean }) {
  const { project, base, search } = useDocumentLocation();
  const read = useCallback(() => documents.get(project.id, id), [project.id, id]);
  const { state, retry } = useRegistryRead(read);
  const navigate = useNavigate();
  const detail = `${base}/${id}`;
  if (state.status !== "ready") {
    return <>
      <BackLink to={base + search} label="Tous les documents" />
      <PageHeading level={2} title="Document" />
      {state.status === "error" ? <ReadError error={state.error} retry={retry} />
        : <p className="quiet-text" role="status">Chargement du document…</p>}
    </>;
  }
  if (!edit) return <DocumentDetails document={state.value} />;
  return (
    <>
      <BackLink to={detail + search} label="Retour au document" />
      <PageHeading level={2} title="Modifier le document" description={state.value.title} />
      <DocumentForm document={state.value} cancelTo={detail + search} onSave={async (input) => {
        await documents.update(project.id, id, input);
        navigate(detail + search, { replace: true });
      }} />
    </>
  );
}

export function NewNote() {
  const { project, base, search } = useDocumentLocation();
  const navigate = useNavigate();
  return (
    <>
      <BackLink to={base + search} label="Tous les documents" />
      <PageHeading level={2} title="Nouvelle note" />
      <DocumentForm cancelTo={base + search} onSave={async (input) => {
        const document = await documents.create(project.id, input);
        navigate(`${base}/${document.id}${search}`, { replace: true });
      }} />
    </>
  );
}

function DocumentDetails({ document }: { document: ProjectDocument }) {
  const { project, base, search } = useDocumentLocation();
  const [pending, setPending] = useState(false);
  const [openError, setOpenError] = useState("");

  async function openAttachment() {
    setOpenError("");
    setPending(true);
    try {
      await documents.open(project.id, document.id);
    } catch (error) {
      setOpenError(errorMessage(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <BackLink to={base + search} label="Tous les documents" />
      <PageHeading level={2} title={document.title} description={document.originalName ?? "Note Markdown"}>
        <div className="hub-actions">
          <Link className="button" to={`${base}/${document.id}/modifier${search}`}>
            <Pencil size={15} aria-hidden="true" /> Modifier
          </Link>
          <TrashButton kind="document" id={document.id} returnTo={base + search} />
        </div>
      </PageHeading>
      <Tags tags={document.tags} />
      {document.markdown !== null ? (
        <section className="document-content" aria-label="Contenu de la note">
          {document.markdown.trim()
            ? <Markdown components={markdownComponents} skipHtml disallowedElements={["a", "img"]} unwrapDisallowed>{document.markdown}</Markdown>
            : <p className="quiet-text">Cette note est vide.</p>}
        </section>
      ) : (
        <AttachmentPreview key={`${project.id}/${document.id}`} projectId={project.id} id={document.id}
          name={document.originalName ?? document.title}>
          <button className="button" type="button" disabled={pending} onClick={() => void openAttachment()}>
            <FileText size={16} aria-hidden="true" /> Ouvrir la copie locale
          </button>
          {openError && <p className="error-text" role="alert">{openError}</p>}
        </AttachmentPreview>
      )}
      {document.markdown !== null && <ItemHistory kind="document" id={document.id} />}
    </>
  );
}

function DocumentForm({ document, cancelTo, onSave }: {
  document?: ProjectDocument;
  cancelTo: string;
  onSave: (input: DocumentInput) => Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>();
  const note = !document || document.markdown !== null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    setPending(true);
    setError(undefined);
    try {
      await onSave({
        title: String(values.get("title") ?? ""),
        tags: String(values.get("tags") ?? "").split(","),
        markdown: note ? String(values.get("markdown") ?? "") : null,
      });
    } catch (failure) {
      setError(failure);
      if (failure instanceof RegistryError && failure.field) {
        const field = form.elements.namedItem(failure.field);
        if (field instanceof HTMLElement) field.focus();
      }
    } finally {
      setPending(false);
    }
  }

  const field = error instanceof RegistryError ? error.field : undefined;
  return (
    <form className="project-form document-form" onSubmit={(event) => void submit(event)} aria-busy={pending}>
      <div className="project-field">
        <label htmlFor="document-title">Titre</label>
        <input id="document-title" name="title" required maxLength={160} readOnly={pending}
          defaultValue={document?.title} aria-invalid={field === "title"} />
      </div>
      <div className="project-field">
        <label htmlFor="document-tags">Tags <span>Facultatif</span></label>
        <input id="document-tags" name="tags" readOnly={pending} defaultValue={document?.tags.join(", ")}
          aria-describedby="document-tags-help" aria-invalid={field === "tags"} />
        <p className="quiet-text" id="document-tags-help">Sépare les tags par une virgule.</p>
      </div>
      {note && (
        <div className="project-field">
          <label htmlFor="document-markdown">Contenu Markdown</label>
          <textarea id="document-markdown" name="markdown" readOnly={pending} rows={12}
            aria-invalid={field === "markdown"} defaultValue={document?.markdown ?? ""} spellCheck />
        </div>
      )}
      {error !== undefined && <p id="document-form-error" className="error-text" role="alert">{errorMessage(error)}</p>}
      <div className="form-actions">
        {!pending && <Link className="button" to={cancelTo}>Annuler</Link>}
        <button type="submit" className="button button-primary" disabled={pending}>
          {pending ? "Enregistrement…" : document ? "Enregistrer" : "Créer la note"}
        </button>
      </div>
    </form>
  );
}
