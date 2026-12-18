import { DateInput } from "../../ui/DateTimeInput";
import { useDateTime } from "../appearance/dateTime";
import { Plus, Unlink } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { isStatus, planning, statusLabels, type Milestone, type Planning, type Status, type Task } from "../../api/planning";
import { errorMessage, RegistryError } from "../../api/registry";
import { TrashButton } from "../organizer/Actions";
import { TaskDependencies } from "../organizer/Dependencies";
import { PageHeading } from "../../ui/PageHeading";
import { BackLink } from "../projects/ProjectNavigation";
import { MilestoneProgress, planningPath, planningViewSearch, PlanningReadError, StatusOptions, TaskDate, type Section } from "./PlanningViews";
import { usePlanning, usePlanningMutation, usePlanningProject } from "./usePlanning";

const getText = (data: FormData, name: string) => String(data.get(name) ?? "");
const getOptional = (data: FormData, name: string) => getText(data, name) || null;

function validStatus(value: FormDataEntryValue | null): Status {
  return isStatus(value) ? value : "todo";
}

export function PlanningEditor({ section }: { section: Section }) {
  const project = usePlanningProject();
  const { itemId } = useParams();
  const [parameters] = useSearchParams();
  const query = usePlanning(project.id);
  const base = planningPath(project.id, section);
  const viewSearch = planningViewSearch(parameters, section);
  const back = base + viewSearch;
  const backLabel = section === "taches" ? "Toutes les tâches" : "Tous les jalons";
  const title = section === "taches" ? "Tâche" : "Jalon";
  const item = section === "taches"
    ? query.data?.tasks.find(task => task.id === itemId)
    : query.data?.milestones.find(milestone => milestone.id === itemId);

  if (!query.data) {
    return <>
      <BackLink to={back} label={backLabel} />
      <PageHeading level={2} title={title} />
      {query.isError ? <PlanningReadError error={query.error} retry={() => void query.refetch()} />
        : <p className="quiet-text" role="status">Chargement…</p>}
    </>;
  }
  if (itemId && !item) {
    return <>
      <BackLink to={back} label={backLabel} />
      <PageHeading level={2} title={title + " introuvable"} />
      {query.isError && <PlanningReadError error={query.error} retry={() => void query.refetch()} />}
    </>;
  }
  return <>
    <BackLink to={back} label={backLabel} />
    {query.isError && <PlanningReadError error={query.error} retry={() => void query.refetch()} />}
    {section === "taches"
      ? <TaskEditor key={itemId ?? "nouveau"} data={query.data} task={query.data.tasks.find(task => task.id === itemId)}
          back={back} viewSearch={viewSearch} parent={parameters.get("parent")} milestone={parameters.get("jalon")} />
      : <MilestoneEditor key={itemId ?? "nouveau"} data={query.data}
          milestone={query.data.milestones.find(milestone => milestone.id === itemId)} back={back} viewSearch={viewSearch} />}
  </>;
}

function PlanningForm({ submitLabel, cancelTo, onSave, children }: {
  submitLabel: string;
  cancelTo?: string;
  onSave: (data: FormData) => Promise<void>;
  children: ReactNode;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>();
  const submitting = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const field = error instanceof RegistryError ? error.field : undefined;

  useEffect(() => {
    if (!field || pending) return;
    const input = form.current?.elements.namedItem(field);
    if (input instanceof HTMLElement) input.focus();
  }, [field, pending]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const data = new FormData(event.currentTarget);
    submitting.current = true;
    setPending(true);
    setError(undefined);
    try {
      await onSave(data);
    } catch (failure) {
      setError(failure);
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return (
    <form ref={form} className="project-form" aria-busy={pending} onSubmit={(event) => void submit(event)}>
      <fieldset className="planning-form-fields" disabled={pending}>
        {children}
      </fieldset>
      {error !== undefined && (
        <p className="error-text" role="alert">{errorMessage(error)}</p>
      )}
      <div className="form-actions">
        {cancelTo && !pending && <Link className="button" to={cancelTo}>Annuler</Link>}
        <button className="button button-primary" type="submit" disabled={pending}>
          {pending ? "Enregistrement…" : submitLabel}
        </button>
      </div>
    </form>
  );
}

function CommonFields({ title, status }: { title?: string; status?: Status }) {
  return <>
    <div className="project-field">
      <label htmlFor="planning-title">Titre</label>
      <input id="planning-title" name="title" required maxLength={160} defaultValue={title} />
    </div>
    <div className="project-field">
      <label htmlFor="planning-status">Statut</label>
      <select id="planning-status" name="status" defaultValue={status ?? "todo"}><StatusOptions /></select>
    </div>
  </>;
}

function allowedParents(tasks: Task[], task: Task | undefined) {
  if (!task) return tasks;
  const children = new Map<string, string[]>();
  for (const item of tasks) {
    if (item.parentId) {
      const ids = children.get(item.parentId) ?? [];
      ids.push(item.id);
      children.set(item.parentId, ids);
    }
  }
  const blocked = new Set<string>();
  const stack = [task.id];
  while (stack.length) {
    const id = stack.pop()!;
    if (blocked.has(id)) continue;
    blocked.add(id);
    for (const child of children.get(id) ?? []) stack.push(child);
  }
  return tasks.filter(item => !blocked.has(item.id));
}

function TaskEditor({ data, task, parent, milestone, back, viewSearch }: {
  data: Planning;
  task?: Task;
  parent: string | null;
  milestone: string | null;
  back: string;
  viewSearch: string;
}) {
  const { formatDate } = useDateTime();
  const project = usePlanningProject();
  const navigate = useNavigate();
  const mutation = usePlanningMutation<string>(project.id);
  const { tasks, milestones } = data;
  const [selectedMilestone, setSelectedMilestone] = useState(
    task?.milestoneId ?? (!task && milestones.some(item => item.id === milestone) ? milestone ?? "" : ""),
  );
  const [manualDate, setManualDate] = useState(task?.dueDate ?? "");
  const inheritedDate = milestones.find(item => item.id === selectedMilestone)?.dueDate;
  const parentOptions = allowedParents(tasks, task);
  const defaultParent = task?.parentId ?? (!task && parentOptions.some(item => item.id === parent) ? parent ?? "" : "");
  const children = task ? tasks.filter(item => item.parentId === task.id) : [];
  const base = planningPath(project.id, "taches");
  const subtaskSearch = new URLSearchParams(viewSearch);
  if (task) subtaskSearch.set("parent", task.id);

  async function save(form: FormData) {
    const id = await mutation.mutateAsync(() => planning.saveTask(project.id, task?.id ?? null, {
      title: getText(form, "title"),
      status: validStatus(form.get("status")),
      parentId: getOptional(form, "parentId"),
      milestoneId: getOptional(form, "milestoneId"),
      startDate: getOptional(form, "startDate"),
      dueDate: getOptional(form, "dueDate"),
    }));
    navigate(task ? back : `${base}/${id}${viewSearch}`, { replace: true });
  }

  return (
    <>
      <PageHeading level={2} title={task?.title ?? (defaultParent ? "Nouvelle sous-tâche" : "Nouvelle tâche")}>
        {task && <TrashButton kind="task" id={task.id} returnTo={back} />}
      </PageHeading>
      {task && <div className="planning-detail-meta"><TaskDate task={task} /></div>}
      <PlanningForm submitLabel={task ? "Enregistrer" : "Créer la tâche"} cancelTo={back} onSave={save}>
        <CommonFields title={task?.title} status={task?.status} />
        <div className="project-field">
          <label htmlFor="parentId">Tâche parente <span>Facultatif</span></label>
          <select id="parentId" name="parentId" defaultValue={defaultParent}>
            <option value="">Aucune tâche parente</option>
            {parentOptions.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select>
        </div>
        <div className="project-field">
          <label htmlFor="milestoneId">Jalon <span>Facultatif</span></label>
          <select id="milestoneId" name="milestoneId" value={selectedMilestone} onChange={event => setSelectedMilestone(event.target.value)}>
            <option value="">Aucun jalon</option>
            {milestones.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select>
        </div>
        <div className="project-field">
          <label htmlFor="startDate">Date de début <span>Facultatif</span></label>
          <DateInput id="startDate" name="startDate" min="0001-01-01" max="9999-12-31"
            defaultValue={task?.startDate ?? ""} />
        </div>
        <div className="project-field">
          <label htmlFor="dueDate">Échéance propre <span>Facultatif</span></label>
          <DateInput id="dueDate" name="dueDate" min="0001-01-01" max="9999-12-31"
            value={manualDate} onChange={setManualDate} aria-describedby="task-due-hint" />
          <p className="quiet-text" id="task-due-hint">
            {inheritedDate && !manualDate ? `Échéance héritée du jalon · ${formatDate(inheritedDate)}`
              : "Laisse ce champ vide pour suivre automatiquement la date du jalon."}
          </p>
        </div>
      </PlanningForm>
      {task && <TaskDependencies project={project.id} task={task} tasks={tasks} base={base} search={viewSearch} />}
      {task && (
        <section className="planning-related" aria-labelledby="subtasks-heading">
          <div className="planning-related-header">
            <h3 id="subtasks-heading">Sous-tâches</h3>
            <Link className="button" to={`${base}/nouveau?${subtaskSearch}`}><Plus size={15} aria-hidden="true" /> Nouvelle sous-tâche</Link>
          </div>
          {children.length ? (
            <ul className="planning-list">
              {children.map(item => (
                <li className="planning-entry" key={item.id}>
                  <Link className="planning-entry-title" to={`${base}/${item.id}${viewSearch}`}>{item.title}</Link>
                  <span className="planning-chip">{statusLabels[item.status]}</span>
                </li>
              ))}
            </ul>
          ) : <p className="quiet-text">Aucune sous-tâche.</p>}
        </section>
      )}
    </>
  );
}

function MilestoneEditor({ data, milestone, back, viewSearch }: {
  data: Planning;
  milestone?: Milestone;
  back: string;
  viewSearch: string;
}) {
  const project = usePlanningProject();
  const navigate = useNavigate();
  const mutation = usePlanningMutation<string>(project.id);
  const base = planningPath(project.id, "jalons");

  async function save(form: FormData) {
    const id = await mutation.mutateAsync(() => planning.saveMilestone(project.id, milestone?.id ?? null, {
      title: getText(form, "title"),
      status: validStatus(form.get("status")),
      dueDate: getText(form, "dueDate"),
    }));
    navigate(milestone ? back : `${base}/${id}${viewSearch}`, { replace: true });
  }

  return (
    <>
      <PageHeading level={2} title={milestone?.title ?? "Nouveau jalon"} />
      {milestone && <div className="planning-detail-meta"><MilestoneProgress milestone={milestone} /></div>}
      <PlanningForm submitLabel={milestone ? "Enregistrer" : "Créer le jalon"} cancelTo={back} onSave={save}>
        <CommonFields title={milestone?.title} status={milestone?.status} />
        <div className="project-field">
          <label htmlFor="dueDate">Date du jalon</label>
          <DateInput id="dueDate" name="dueDate" required min="0001-01-01" max="9999-12-31" defaultValue={milestone?.dueDate} />
        </div>
      </PlanningForm>
      {milestone && <MilestoneTasks milestone={milestone} data={data} />}
    </>
  );
}

function MilestoneTasks({ milestone, data }: { milestone: Milestone; data: Planning }) {
  const project = usePlanningProject();
  const mutation = usePlanningMutation<void>(project.id);
  const [selection, setSelection] = useState("");
  const assigned = data.tasks.filter(item => item.milestoneId === milestone.id);
  const available = data.tasks.filter(item => item.milestoneId !== milestone.id);
  const milestoneNames = new Map(data.milestones.map(item => [item.id, item.title]));
  const tasksPath = planningPath(project.id, "taches");

  async function assign(task: string, target: string | null) {
    try {
      await mutation.mutateAsync(() => planning.assignTask(project.id, task, target));
      if (target) setSelection("");
    } catch {
      // The error is displayed with the assignment controls.
    }
  }

  return (
    <section className="planning-related" aria-labelledby="milestone-tasks-heading">
      <div className="planning-related-header">
        <h3 id="milestone-tasks-heading">Tâches rattachées</h3>
        <Link className="button" to={`${tasksPath}/nouveau?jalon=${milestone.id}`}>
          <Plus size={15} aria-hidden="true" /> Nouvelle tâche liée
        </Link>
      </div>
      {available.length > 0 && (
        <form className="assign-task" onSubmit={event => {
          event.preventDefault();
          if (selection && !mutation.isPending) void assign(selection, milestone.id);
        }}>
          <div className="project-field">
            <label htmlFor="assign-existing">Tâche à rattacher</label>
            <select id="assign-existing" value={selection} onChange={event => setSelection(event.target.value)}>
              <option value="">Choisir une tâche</option>
              {available.map(item => (
                <option key={item.id} value={item.id}>
                  {item.title}{item.milestoneId ? ` · Jalon actuel : ${milestoneNames.get(item.milestoneId)}` : ""}
                </option>
              ))}
            </select>
          </div>
          <button className="button" type="submit" disabled={!selection || mutation.isPending}>Rattacher</button>
        </form>
      )}
      {mutation.isError && <p className="error-text" role="alert">{errorMessage(mutation.error)}</p>}
      {assigned.length ? (
        <ul className="planning-list">
          {assigned.map(task => (
            <li className="planning-entry" key={task.id}>
              <div className="planning-entry-summary">
                <Link className="planning-entry-title" to={`${tasksPath}/${task.id}`}>{task.title}</Link>
                <div className="planning-metadata"><span>{statusLabels[task.status]}</span><TaskDate task={task} /></div>
              </div>
              <button className="button" type="button" disabled={mutation.isPending}
                aria-label={`Détacher ${task.title}`} onClick={() => void assign(task.id, null)}>
                <Unlink size={15} aria-hidden="true" /> Détacher
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="quiet-text">Aucune tâche rattachée à ce jalon.</p>}
    </section>
  );
}
