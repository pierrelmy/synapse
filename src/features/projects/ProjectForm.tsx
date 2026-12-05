import { useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { accentLabels, accents, errorMessage, isAccent, RegistryError, type Project, type ProjectInput } from "../../api/registry";

export function ProjectForm({ project, cancelTo, onSave }: {
  project?: Project;
  cancelTo: string;
  onSave: (input: ProjectInput) => Promise<void>;
}) {
  const [error, setError] = useState<RegistryError>();
  const [pending, setPending] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const submitting = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const data = new FormData(event.currentTarget);
    const accent = data.get("accent");
    submitting.current = true;
    setPending(true);
    setError(undefined);
    try {
      await onSave({
        name: String(data.get("name") ?? ""),
        description: String(data.get("description") ?? ""),
        repositoryUrl: String(data.get("repositoryUrl") ?? "").trim() || null,
        accent: isAccent(accent) ? accent : null,
      });
    } catch (failure) {
      const registryFailure = failure instanceof RegistryError
        ? failure
        : new RegistryError("unexpected", errorMessage(failure));
      setError(registryFailure);
      if (registryFailure.field) {
        const field = form.current?.elements.namedItem(registryFailure.field);
        if (field instanceof HTMLElement) field.focus();
      }
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  const fieldError = (field: keyof ProjectInput) =>
    error?.field === field ? <p id={`${field}-error`} className="error-text" role="alert">{error.message}</p> : null;

  return (
    <form className="project-form" ref={form} onSubmit={(event) => void submit(event)} onChange={(event) => {
      const field = event.target;
      if ((field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && error?.field === field.name) {
        setError(undefined);
      }
    }}>
      <div className="project-field">
        <label htmlFor="name">Nom du projet</label>
        <input id="name" name="name" defaultValue={project?.name} required maxLength={120}
          readOnly={pending} aria-invalid={error?.field === "name"} aria-describedby={error?.field === "name" ? "name-error" : undefined} />
        {fieldError("name")}
      </div>
      <div className="project-field">
        <label htmlFor="description">Description <span>Facultatif</span></label>
        <textarea id="description" name="description" defaultValue={project?.description} rows={5} maxLength={4000}
          readOnly={pending} aria-invalid={error?.field === "description"} aria-describedby={error?.field === "description" ? "description-error" : undefined} />
        {fieldError("description")}
      </div>
      <div className="project-field">
        <label htmlFor="repositoryUrl">Lien du dépôt <span>Facultatif</span></label>
        <input id="repositoryUrl" name="repositoryUrl" type="url" defaultValue={project?.repositoryUrl ?? ""}
          placeholder="https://github.com/organisation/depot" maxLength={2048}
          readOnly={pending} aria-invalid={error?.field === "repositoryUrl"}
          aria-describedby={error?.field === "repositoryUrl" ? "repositoryUrl-help repositoryUrl-error" : "repositoryUrl-help"} />
        <p id="repositoryUrl-help" className="quiet-text">Lien HTTPS vers GitHub ou GitLab.</p>
        {fieldError("repositoryUrl")}
      </div>
      <div className="project-field">
        <label htmlFor="accent">Couleur du projet</label>
        <select id="accent" name="accent" defaultValue={project?.accent ?? ""} disabled={pending}>
          <option value="">Couleur de l’application</option>
          {accents.map((accent) => <option key={accent} value={accent}>{accentLabels[accent]}</option>)}
        </select>
        <p className="quiet-text">La couleur de l’application suit le réglage Apparence.</p>
      </div>
      {error && !error.field && <p role="alert" className="error-text">{error.message}</p>}
      <div className="form-actions">
        {pending ? <span role="status" className="quiet-text">Enregistrement…</span> : <Link className="button" to={cancelTo}>Annuler</Link>}
        <button className="button button-primary" type="submit" disabled={pending}>
          {project ? "Enregistrer" : "Créer le projet"}
        </button>
      </div>
    </form>
  );
}
