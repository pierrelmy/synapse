import { Menu, MenuButton, MenuItem, MenuItems } from "@headlessui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDateTime } from "../appearance/dateTime";
import { CalendarDays, ChartGantt, Check, Circle, CircleCheck, CircleDot, Flag, GripVertical, Kanban, List, ListChecks, Plus } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { isStatus, planning, statusLabels, statuses, type Milestone, type Status, type Task } from "../../api/planning";
import { errorMessage } from "../../api/registry";
import { isPlanningMode, viewPreferences, type PlanningMode } from "../../api/viewPreferences";
import { announceUndo, useRegistryRefresh } from "../organizer/Actions";
import { activeDependencyCounts, DependencyBadges, indexTaskRelations, useDependencies, type DependencyCounts } from "../organizer/Dependencies";
import { AnimatedNumber } from "../../ui/AnimatedNumber";
import { PageHeading } from "../../ui/PageHeading";
import { hasTaskFilters, readTaskViewOptions, TaskViewOptions, taskFilterKeys, taskViewKeys, visibleTasks, type TaskViewOption } from "./TaskViewOptions";
import { PlanningGantt } from "./PlanningGantt";
import { taskHierarchy } from "./taskHierarchy";
import { usePlanning, usePlanningMutation, usePlanningProject } from "./usePlanning";
import "./planning.css";

export type Section = "taches" | "jalons";

export function planningPath(projectId: string, section: Section) {
  return `/projets/${projectId}/${section}`;
}

export function planningViewSearch(parameters: URLSearchParams, section: Section) {
  const saved = new URLSearchParams();
  const view = parameters.get("vue");
  if (isPlanningMode(view)) saved.set("vue", view);
  if (section === "taches") {
    const options = readTaskViewOptions(parameters);
    for (const key of taskViewKeys) {
      if (options[key]) saved.set(key, options[key]);
    }
  }
  return saved.size ? `?${saved}` : "";
}

const planningViewKey = (projectId: string, section: Section) => ["planning-view", projectId, section];

export function MilestoneProgress({ milestone }: { milestone: Milestone }) {
  if (!milestone.taskCount) return <span className="quiet-text">Aucune tâche rattachée</span>;
  return (
    <span className="milestone-progress">
      <progress max={milestone.taskCount} value={milestone.completedCount} aria-label="Tâches terminées" />
      <span><AnimatedNumber value={milestone.completedCount} /> / <AnimatedNumber value={milestone.taskCount} /> {milestone.taskCount === 1 ? "tâche terminée" : "tâches terminées"}</span>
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

function StatusIcon({ status }: { status: Status }) {
  const Icon = status === "done" ? CircleCheck : status === "in_progress" ? CircleDot : Circle;
  return <Icon className="planning-status-icon" data-status={status} size={16} aria-hidden="true" />;
}

function TaskStatusMenu({ entry, pending, onChange }: {
  entry: Entry;
  pending: boolean;
  onChange: (status: Status) => void;
}) {
  return (
    <Menu>
      <MenuButton id={`status-${entry.id}`} className="planning-status-trigger" disabled={pending}
        aria-label={`Modifier le statut de ${entry.title} (actuel : ${statusLabels[entry.status]})`}
        title={statusLabels[entry.status]}>
        <StatusIcon status={entry.status} />
      </MenuButton>
      <MenuItems className="planning-status-menu" anchor={{ to: "bottom start", gap: 4 }} modal={false}>
        {statuses.map(status => (
          <MenuItem key={status}>
            <button type="button" aria-current={status === entry.status ? "true" : undefined}
              onClick={() => onChange(status)}>
              <StatusIcon status={status} />
              <span>{statusLabels[status]}</span>
              {status === entry.status && <Check size={14} aria-hidden="true" />}
            </button>
          </MenuItem>
        ))}
      </MenuItems>
    </Menu>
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

function taskEntries(tasks: Task[], allTasks: Task[], milestones: Milestone[],
  counts: Map<string, DependencyCounts>, nested: boolean): Entry[] {
  const names = new Map(allTasks.map(task => [task.id, task.title]));
  const milestoneNames = new Map(milestones.map(milestone => [milestone.id, milestone.title]));
  const entry = (task: Task, depth: number): Entry => {
    const relations = counts.get(task.id);
    return {
      id: task.id,
      title: task.title,
      status: task.status,
      depth,
      metadata: <>
        {task.parentId && !depth && names.has(task.parentId) && <span>Sous-tâche de {names.get(task.parentId)}</span>}
        {task.milestoneId && <span><Flag size={14} aria-hidden="true" />{milestoneNames.get(task.milestoneId)}</span>}
        <TaskDate task={task} />
        {relations && <DependencyBadges {...relations} />}
      </>,
    };
  };
  if (!nested) return tasks.map(task => entry(task, 0));

  return taskHierarchy(tasks).map(({ item, depth }) => entry(item, depth));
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
  const inlineStatus = isTasks && !board && !gantt;
  const title = isTasks ? "Tâches" : "Jalons";
  const search = planningViewSearch(parameters, section);
  const options = readTaskViewOptions(parameters);
  const filtered = isTasks && hasTaskFilters(options);
  const allTasks = query.data?.tasks ?? [];
  const milestones = query.data?.milestones ?? [];
  const relations = indexTaskRelations(allTasks, dependencies.data ?? []);
  const relationCounts = new Map<string, DependencyCounts>();
  for (const task of allTasks) {
    const related = relations.get(task.id);
    if (related) relationCounts.set(task.id, activeDependencyCounts(task.status, related));
  }
  const shownTasks = isTasks ? visibleTasks(allTasks, options, relationCounts) : [];
  const hasItems = isTasks ? allTasks.length > 0 : milestones.length > 0;
  const nothingMatches = filtered && !shownTasks.length;
  const waitingForRelations = isTasks && Boolean(options.blocage) && !dependencies.data;
  const viewError = updateView.error ?? savedView.error;
  const entries = query.data && !gantt
    ? (isTasks
      ? taskEntries(shownTasks, allTasks, milestones, relationCounts, !board && !options.groupe)
      : milestones.map((milestone): Entry => ({
        ...milestone,
        metadata: <>
          <span><CalendarDays size={14} aria-hidden="true" /><time dateTime={milestone.dueDate}>{formatDate(milestone.dueDate)}</time></span>
          <MilestoneProgress milestone={milestone} />
        </>,
      })))
    : [];

  const taskMilestones = new Map(shownTasks.map(task => [task.id, task.milestoneId ?? "none"]));
  const listGroups = isTasks && !gantt && !board && options.groupe === "status"
    ? statuses.map(status => ({ id: status, title: statusLabels[status], entries: entries.filter(entry => entry.status === status) }))
    : isTasks && !gantt && !board && options.groupe === "milestone"
      ? [...milestones.map(({ id, title }) => ({ id, title })), { id: "none", title: "Sans jalon" }].map(group => ({
        ...group, entries: entries.filter(entry => taskMilestones.get(entry.id) === group.id),
      }))
      : [];

  const completedMilestones = milestones.filter(item => item.status === "done").length;

  function updateOption(key: TaskViewOption, value: string) {
    const next = new URLSearchParams(parameters);
    if (value) next.set(key, value);
    else next.delete(key);
    setParameters(next, { replace: true, preventScrollReset: true });
  }

  function resetOptions(keys: readonly TaskViewOption[]) {
    const next = new URLSearchParams(parameters);
    for (const key of keys) next.delete(key);
    setParameters(next, { replace: true, preventScrollReset: true });
  }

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

  async function move(entry: Entry, status: Status, restoreControlFocus = false) {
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
      if (restoreControlFocus) setRestoreFocus(entry.id);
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
            {inlineStatus ? (
              <TaskStatusMenu entry={entry} pending={mutation.isPending} onChange={status => void move(entry, status, true)} />
            ) : isTasks ? <StatusIcon status={entry.status} />
              : <Flag className="planning-milestone-icon" size={16} aria-hidden="true" />}
            <Link className="planning-entry-title" draggable={false} to={`${base}/${entry.id}${search}`}>{entry.title}</Link>
          </div>
          <div className="planning-metadata">{entry.metadata}</div>
        </div>
        {!inlineStatus && (
          <select id={`status-${entry.id}`} className="planning-select" data-status={entry.status}
            aria-label={`Statut de ${entry.title}`} value={entry.status} aria-disabled={mutation.isPending}
            onChange={(event) => {
              const status = event.target.value;
              if (isStatus(status)) void move(entry, status, true);
            }}
          >
            <StatusOptions />
          </select>
        )}
      </li>
    );
  }

  return (
    <div className="planning-page" data-section={section}>
      <PageHeading level={2} title={title}>
        <Link className="button button-primary" to={`${base}/nouveau${search}`}>
          <Plus size={16} aria-hidden="true" />{isTasks ? "Nouvelle tâche" : "Nouveau jalon"}
        </Link>
      </PageHeading>
      <div className="planning-controls">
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
        {isTasks && <TaskViewOptions options={options} milestones={milestones} allowGrouping={!board && !gantt}
          dependenciesReady={Boolean(dependencies.data)} update={updateOption} reset={() => resetOptions(taskViewKeys)} />}
      </div>
      {query.data && hasItems && !waitingForRelations && <div className="planning-results">
        <p role="status">
          {isTasks ? `${shownTasks.length}${filtered ? ` sur ${allTasks.length}` : ""} ${(filtered ? allTasks.length : shownTasks.length) === 1 ? "tâche" : "tâches"}`
            : `${milestones.length} ${milestones.length === 1 ? "jalon" : "jalons"} · ${completedMilestones} terminé${completedMilestones > 1 ? "s" : ""}`}
        </p>
        {filtered && <button className="button" type="button" onClick={() => resetOptions(taskFilterKeys)}>Effacer les filtres</button>}
      </div>}
      <p className="planning-feedback" role="status">{announcement}</p>
      {viewError && <p className="error-text" role="alert">{errorMessage(viewError)}</p>}
      {mutation.isError && <p className="error-text" role="alert">{errorMessage(mutation.error)}</p>}
      {query.isError && <PlanningReadError error={query.error} retry={() => void query.refetch()} />}
      {query.isPending && <p className="quiet-text" role="status">Chargement…</p>}
      {isTasks && dependencies.isError && <PlanningReadError error={dependencies.error} retry={() => void dependencies.refetch()} />}
      {waitingForRelations && dependencies.isPending && <p className="quiet-text" role="status">Chargement des dépendances…</p>}
      {query.data && !waitingForRelations && (!hasItems || nothingMatches ? (
        <section className="empty-panel" aria-labelledby="empty-planning">
          <div className="empty-icon">{isTasks ? <ListChecks size={24} aria-hidden="true" /> : <Flag size={24} aria-hidden="true" />}</div>
          <h3 id="empty-planning">{nothingMatches && hasItems ? "Aucune tâche ne correspond" : isTasks ? "Aucune tâche" : "Aucun jalon"}</h3>
          <p>{nothingMatches && hasItems ? "Modifie la recherche ou les filtres d’affichage."
            : isTasks ? "Ajoute une tâche pour organiser le travail du projet." : "Ajoute un jalon pour planifier une étape du projet."}</p>
        </section>
      ) : gantt ? (
        <PlanningGantt key={base} tasks={isTasks ? shownTasks : undefined} milestones={milestones}
          dependencies={dependencies.data ?? []} relationCounts={relationCounts} allTasks={allTasks}
          customOrder={Boolean(options.tri) && isTasks} base={base} search={search} />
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
                <header><h3 id={`column-${status}`}><StatusIcon status={status} />{statusLabels[status]}</h3><span className="planning-count"><AnimatedNumber value={cards.length} /></span></header>
                {cards.length ? <ul>{cards.map(renderEntry)}</ul> : <p className="quiet-text">Aucun élément</p>}
              </section>
            );
          })}
        </div>
      ) : listGroups.length ? (
        <div className="planning-list-groups">
          {listGroups.filter(group => group.entries.length > 0).map(group => (
            <section key={group.id} aria-labelledby={`planning-group-${group.id}`}>
              <h3 id={`planning-group-${group.id}`}>{group.title} <span className="planning-count">{group.entries.length}</span></h3>
              <ul className="planning-list">{group.entries.map(renderEntry)}</ul>
            </section>
          ))}
        </div>
      ) : (
        <ul className="planning-list" aria-label={title}>{entries.map(renderEntry)}</ul>
      ))}
    </div>
  );
}
