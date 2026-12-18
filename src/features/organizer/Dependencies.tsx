import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownRight, ArrowUpRight, Link2, Lock, Plus, X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { organizer, type Dependency } from "../../api/organizer";
import { statusLabels, type Task } from "../../api/planning";
import { errorMessage } from "../../api/registry";

const dependencyKey = (project: string) => ["dependencies", project];

export function useDependencies(project: string, enabled = true) {
  return useQuery({ queryKey: dependencyKey(project), queryFn: () => organizer.dependencies(project),
    enabled, networkMode: "always", retry: false });
}

type Relations = { blockedBy: Task[]; blocks: Task[] };
export type DependencyCounts = { blockedBy: number; blocks: number };

export function activeDependencyCounts(status: Task["status"], relations: Relations): DependencyCounts {
  if (status === "done") return { blockedBy: 0, blocks: 0 };
  return {
    blockedBy: relations.blockedBy.filter(task => task.status !== "done").length,
    blocks: relations.blocks.filter(task => task.status !== "done").length,
  };
}

export function indexTaskRelations(tasks: Task[], dependencies: Dependency[]) {
  const byId = new Map(tasks.map(task => [task.id, task]));
  const index = new Map<string, Relations>();
  function relationsFor(id: string) {
    let relations = index.get(id);
    if (!relations) {
      relations = { blockedBy: [], blocks: [] };
      index.set(id, relations);
    }
    return relations;
  }
  for (const { taskId, prerequisiteId } of dependencies) {
    const task = byId.get(taskId);
    const prerequisite = byId.get(prerequisiteId);
    if (task && prerequisite) {
      relationsFor(taskId).blockedBy.push(prerequisite);
      relationsFor(prerequisiteId).blocks.push(task);
    }
  }
  return index;
}

export function DependencyBadges({ blockedBy, blocks }: { blockedBy: number; blocks: number }) {
  return <>
    {blockedBy > 0 && <span className="planning-relation-badge" data-direction="blockedBy"
      title={`En attente de ${blockedBy} tâche${blockedBy === 1 ? "" : "s"}`}>
      <Lock size={13} aria-hidden="true" /> Bloquée · {blockedBy}
    </span>}
    {blocks > 0 && <span className="planning-relation-badge">
      <ArrowUpRight size={13} aria-hidden="true" /> Bloque {blocks}
    </span>}
  </>;
}

const directions = ["blockedBy", "blocks"] as const;
type Direction = typeof directions[number];
const labels = { blockedBy: "Bloquée par", blocks: "Bloque" };

export function TaskDependencies({ project, task, tasks, base, search }: {
  project: string; task: Task; tasks: Task[]; base: string; search: string;
}) {
  const query = useDependencies(project);
  const cache = useQueryClient();
  const [direction, setDirection] = useState<Direction>("blockedBy");
  const [choice, setChoice] = useState("");
  const relations = indexTaskRelations(tasks, query.data ?? []).get(task.id);
  const choices = tasks.filter(item => item.id !== task.id && !directions.some(
    key => relations?.[key].some(related => related.id === item.id),
  ));
  const mutation = useMutation({
    mutationFn: ({ key, id, enabled }: { key: Direction; id: string; enabled: boolean }) =>
      key === "blockedBy"
        ? organizer.setDependency(project, task.id, id, enabled)
        : organizer.setDependency(project, id, task.id, enabled),
    networkMode: "always",
    onSuccess: async (_, { enabled }) => {
      if (enabled) setChoice("");
      await Promise.all([
        cache.invalidateQueries({ queryKey: dependencyKey(project) }),
        cache.invalidateQueries({ queryKey: ["deadlines"] }),
      ]);
    },
  });

  return <section className="planning-related" aria-labelledby="task-dependencies">
    <div className="planning-related-header">
      <h3 id="task-dependencies"><Link2 size={17} aria-hidden="true" /> Dépendances</h3>
      {relations && <div className="planning-metadata"><DependencyBadges {...activeDependencyCounts(task.status, relations)} /></div>}
    </div>
    {query.isError && <div className="read-error">
      <p role="alert">{errorMessage(query.error)}</p>
      <button className="button" type="button" onClick={() => void query.refetch()}>Réessayer</button>
    </div>}
    {query.isPending && <p role="status">Chargement…</p>}
    {query.data && <div className="planning-dependency-panel">
      <div className="planning-relation-groups">
        {directions.map(key => {
          const related = relations?.[key] ?? [];
          const Icon = key === "blockedBy" ? ArrowDownRight : ArrowUpRight;
          return <div className="planning-relation-group" key={key}>
            <h4><Icon size={15} aria-hidden="true" /> {labels[key]}</h4>
            {related.length ? <ul className="planning-list">
              {related.map(item => <li className="planning-entry" key={item.id}>
                <div className="planning-entry-summary">
                  <Link className="planning-entry-title" to={`${base}/${item.id}${search}`}>{item.title}</Link>
                  <div className="planning-metadata">{statusLabels[item.status]}</div>
                </div>
                <button className="button planning-unlink" type="button" disabled={mutation.isPending}
                  aria-label={`Retirer le lien « ${labels[key]} » avec ${item.title}`}
                  onClick={() => mutation.mutate({ key, id: item.id, enabled: false })}>
                  <X size={15} aria-hidden="true" />
                </button>
              </li>)}
            </ul> : <p className="quiet-text">Aucune tâche liée</p>}
          </div>;
        })}
      </div>
      {choices.length > 0 && <form className="planning-dependency-form" onSubmit={event => {
        event.preventDefault();
        if (choice && !mutation.isPending) mutation.mutate({ key: direction, id: choice, enabled: true });
      }}>
        <label className="project-field">Relation
          <select value={direction} disabled={mutation.isPending}
            onChange={event => setDirection(event.target.value === "blocks" ? "blocks" : "blockedBy")}>
            {directions.map(key => <option key={key} value={key}>{labels[key]}</option>)}
          </select>
        </label>
        <label className="project-field">Tâche du projet
          <select value={choice} disabled={mutation.isPending} onChange={event => setChoice(event.target.value)}>
            <option value="">Choisir une tâche</option>
            {choices.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select>
        </label>
        <button className="button" type="submit" disabled={mutation.isPending || !choice}>
          <Plus size={15} aria-hidden="true" /> Ajouter le lien
        </button>
      </form>}
      {mutation.isError && <p role="alert" className="error-text">{errorMessage(mutation.error)}</p>}
    </div>}
  </section>;
}
