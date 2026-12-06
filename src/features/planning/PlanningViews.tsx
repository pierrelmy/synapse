import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDateTime } from "../appearance/dateTime";
import { CalendarDays, ChartGantt, Flag, GripVertical, Kanban, List, ListChecks, Plus } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { isStatus, planning, statusLabels, statuses, type Milestone, type Status, type Task } from "../../api/planning";
import { errorMessage } from "../../api/registry";
import { isPlanningMode, viewPreferences, type PlanningMode } from "../../api/viewPreferences";
import { announceUndo, useRegistryRefresh } from "../organizer/Actions";
import { useDependencies } from "../organizer/Dependencies";
import { AnimatedNumber } from "../../ui/AnimatedNumber";
import { PageHeading } from "../../ui/PageHeading";
import { PlanningGantt } from "./PlanningGantt";
import { usePlanning, usePlanningMutation, usePlanningProject } from "./usePlanning";
import "./planning.css";

export type Section = "taches" | "jalons";

export function planningPath(projectId: string, section: Section) {
  return `/projets/${projectId}/${section}`;
}

export function planningViewSearch(view: string | null) {
  return isPlanningMode(view) ? `?vue=${view}` : "";
}

const planningViewKey = (projectId: string, section: Section) => ["planning-view", projectId, section];

export function MilestoneProgress({ milestone }: { milestone: Milestone }) {
  if (!milestone.taskCount) return <span className="quiet-text">Aucune tâche rattachée</span>;
  return (
    <span className="milestone-progress">
      <progress max={milestone.taskCount} value={milestone.completedCount} aria-label="Tâches terminées" />
      <span><AnimatedNumber value={milestone.completedCount} /> sur <AnimatedNumber value={milestone.taskCount} /> {milestone.taskCount === 1 ? "terminée" : "terminées"}</span>
    </span>
  );
}

export function TaskDate({ task }: { task: Task }) {
  const { formatDate } = useDateTime();
  if (!task.effectiveDueDate) return null;
  return (
    <span className="task-date">
      <CalendarDays size={14} aria-hidden="true" />
      <time dateTime={task.effectiveDueDate}>{formatDate(task.effectiveDueDate)}</time>
      {task.dueSource === "milestone" && <span className="planning-chip">Héritée du jalon</span>}
    </span>
  );
}

export function StatusOptions() {
  return statuses.map(status => <option key={status} value={status}>{statusLabels[status]}</option>);
}

export function PlanningReadError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="read-error">
      <p role="alert">{errorMessage(error)}</p>
      <button className="button" type="button" onClick={retry}>Réessayer</button>
    </div>
  );
}

type Entry = {
  id: string;
  title: string;
  status: Status;
  depth?: number;
  metadata: ReactNode;
};

function taskEntries(tasks: Task[], milestones: Milestone[], grouped: boolean): Entry[] {
  const names = new Map(tasks.map(task => [task.id, task.title]));
  const milestoneNames = new Map(milestones.map(milestone => [milestone.id, milestone.title]));
  const entry = (task: Task, depth: number): Entry => ({
    id: task.id,
    title: task.title,
    status: task.status,
    depth,
    metadata: <>
      {task.parentId && <span>Sous-tâche de {names.get(task.parentId)}</span>}
      {task.milestoneId && <span><Flag size={14} aria-hidden="true" />{milestoneNames.get(task.milestoneId)}</span>}
      <TaskDate task={task} />
    </>,
  });
  if (!grouped) return tasks.map(task => entry(task, 0));

  const children = new Map<string | null, Task[]>();
  for (const task of tasks) {
    const siblings = children.get(task.parentId) ?? [];
    siblings.push(task);
    children.set(task.parentId, siblings);
  }
  const ordered: Entry[] = [];
  const stack = (children.get(null) ?? []).slice().reverse().map(task => ({ task, depth: 0 }));
  while (stack.length) {
    const { task, depth } = stack.pop()!;
    ordered.push(entry(task, depth));
    for (const child of (children.get(task.id) ?? []).slice().reverse()) {
      stack.push({ task: child, depth: depth + 1 });
    }
  }
  return ordered;
}

export function PlanningView({ section }: { section: Section }) {
  const { formatDate } = useDateTime();
  const project = usePlanningProject();
  const query = usePlanning(project.id);
  const mutation = usePlanningMutation<void>(project.id);
  const refresh = useRegistryRefresh();
  const dependencies = useDependencies(project.id, section === "taches");
  const [parameters, setParameters] = useSearchParams();
  const cache = useQueryClient();
  const scope = { projectId: project.id, section };
  const savedView = useQuery({
    queryKey: planningViewKey(project.id, section), queryFn: () => viewPreferences.planningView(scope),
    networkMode: "always", staleTime: Infinity, retry: false,
  });
  const updateView = useMutation({
    mutationFn: viewPreferences.setPlanningView,
    networkMode: "always",
    onSuccess: (view, { projectId, section }) => cache.setQueryData(planningViewKey(projectId, section), view),
  });
  const [dragged, setDragged] = useState<string>();
  const [over, setOver] = useState<Status>();
  const [announcement, setAnnouncement] = useState("");
  const [restoreFocus, setRestoreFocus] = useState<string>();
  const viewOverride = parameters.get("vue");
  const changingView = updateView.isPending && updateView.variables.projectId === project.id && updateView.variables.section === section;
  const view = isPlanningMode(viewOverride) ? viewOverride : changingView ? updateView.variables?.view : savedView.data;
  const board = view === "kanban";
  const gantt = view === "gantt";
  const base = planningPath(project.id, section);
  const isTasks = section === "taches";
  const title = isTasks ? "Tâches" : "Jalons";
  const search = planningViewSearch(viewOverride);
  const viewError = updateView.error ?? savedView.error;
  const entries = query.data && !gantt
    ? (isTasks
      ? taskEntries(query.data.tasks, query.data.milestones, !board)
      : query.data.milestones.map((milestone): Entry => ({
        ...milestone,
        metadata: <>
          <span><CalendarDays size={14} aria-hidden="true" /><time dateTime={milestone.dueDate}>{formatDate(milestone.dueDate)}</time></span>
          <MilestoneProgress milestone={milestone} />
        </>,
      })))
    : [];

  useEffect(() => {
    if (!restoreFocus) return;
    document.getElementById(`status-${restoreFocus}`)?.focus();
  }, [restoreFocus]);

  function selectView(view: PlanningMode) {
    updateView.mutate({ ...scope, view });
    if (parameters.has("vue")) {
      const next = new URLSearchParams(parameters);
      next.delete("vue");
      setParameters(next, { replace: true });
    }
  }

  async function move(entry: Entry, status: Status, fromSelect = false) {
    if (entry.status === status || mutation.isPending) return;
    setRestoreFocus(undefined);
    setAnnouncement("");
    const save = isTasks ? planning.taskStatus : planning.milestoneStatus;
    try {
      await mutation.mutateAsync(() => save(project.id, entry.id, status));
      setAnnouncement(`${entry.title} · ${statusLabels[status]}`);
      announceUndo("Statut modifié.", async () => {
        await save(project.id, entry.id, entry.status);
        await refresh();
      });
    } catch {
      // The mutation exposes the error to the view and leaves the saved status in place.
    } finally {
      if (fromSelect) setRestoreFocus(entry.id);
    }
  }

  function renderEntry(entry: Entry) {
    return (
      <li key={entry.id} className="planning-entry" data-depth={Math.min(entry.depth ?? 0, 3)}>
        <div className="planning-entry-summary">
          <div className="planning-entry-heading">
            {board && (
              <span className="planning-drag-handle" draggable={!mutation.isPending}
                title="Glisser pour changer le statut"
                onDragStart={(event) => {
                  event.dataTransfer.setData("text/plain", entry.id);
                  event.dataTransfer.effectAllowed = "move";
                  setDragged(entry.id);
                }}
                onDragEnd={() => { setDragged(undefined); setOver(undefined); }}>
                <GripVertical size={16} aria-hidden="true" />
              </span>
            )}
            <Link className="planning-entry-title" draggable={false} to={`${base}/${entry.id}${search}`}>{entry.title}</Link>
          </div>
          <div className="planning-metadata">{entry.metadata}</div>
        </div>
        <select id={`status-${entry.id}`} className="planning-select" data-status={entry.status}
          aria-label={`Statut de ${entry.title}`} value={entry.status} aria-disabled={mutation.isPending}
          onChange={(event) => {
            const status = event.target.value;
            if (isStatus(status)) void move(entry, status, true);
          }}
        >
          <StatusOptions />
        </select>
      </li>
    );
  }

  return (
    <>
      <PageHeading level={2} title={title}>
        <Link className="button button-primary" to={`${base}/nouveau${search}`}>
          <Plus size={16} aria-hidden="true" />{isTasks ? "Nouvelle tâche" : "Nouveau jalon"}
        </Link>
      </PageHeading>
      <div className="planning-toolbar" role="group" aria-label="Mode d’affichage">
        <button className="button" aria-pressed={!board && !gantt} type="button"
          disabled={savedView.isFetching || changingView} onClick={() => selectView("list")}>
          <List size={15} aria-hidden="true" /> Liste
        </button>
        <button className="button" aria-pressed={board} type="button"
          disabled={savedView.isFetching || changingView} onClick={() => selectView("kanban")}>
          <Kanban size={15} aria-hidden="true" /> Kanban
        </button>
        <button className="button" aria-pressed={gantt} type="button"
          disabled={savedView.isFetching || changingView} onClick={() => selectView("gantt")}>
          <ChartGantt size={15} aria-hidden="true" /> Gantt
        </button>
      </div>
      <p className="planning-feedback" role="status">{announcement}</p>
      {viewError && <p className="error-text" role="alert">{errorMessage(viewError)}</p>}
      {mutation.isError && <p className="error-text" role="alert">{errorMessage(mutation.error)}</p>}
      {query.isError && <PlanningReadError error={query.error} retry={() => void query.refetch()} />}
      {query.isPending && <p className="quiet-text" role="status">Chargement…</p>}
      {query.data && (gantt ? (
        <PlanningGantt tasks={isTasks ? query.data.tasks : undefined} milestones={query.data.milestones}
          dependencies={dependencies.data ?? []} base={base} search={search} />
      ) : board ? (
        <div className="planning-board" aria-label={`Kanban des ${title.toLowerCase()}`}>
          {statuses.map((status) => {
            const cards = entries.filter((entry) => entry.status === status);
            return (
              <section key={status} className="planning-column" data-status={status} data-over={over === status}
                aria-labelledby={`column-${status}`}
                onDragOver={(event) => {
                  if (!dragged) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                  if (over !== status) setOver(status);
                }}
                onDrop={(event) => {
                  if (!dragged) return;
                  event.preventDefault();
                  const entry = entries.find(item => item.id === dragged);
                  if (entry) void move(entry, status);
                  setDragged(undefined);
                  setOver(undefined);
                }}
              >
                <header><h3 id={`column-${status}`}>{statusLabels[status]}</h3><span><AnimatedNumber value={cards.length} /></span></header>
                {cards.length ? <ul>{cards.map(renderEntry)}</ul> : <p className="quiet-text">Aucun élément</p>}
              </section>
            );
          })}
        </div>
      ) : entries.length ? (
        <ul className="planning-list" aria-label={title}>{entries.map(renderEntry)}</ul>
      ) : (
        <section className="empty-panel" aria-labelledby="empty-planning">
          <div className="empty-icon">{isTasks ? <ListChecks size={24} aria-hidden="true" /> : <Flag size={24} aria-hidden="true" />}</div>
          <h3 id="empty-planning">{isTasks ? "Aucune tâche" : "Aucun jalon"}</h3>
          <p>{isTasks ? "Ajoute une tâche pour organiser le travail du projet." : "Ajoute un jalon pour planifier une étape du projet."}</p>
        </section>
      ))}
    </>
  );
}
