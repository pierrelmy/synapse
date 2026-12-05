import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { organizer } from "../../api/organizer";
import { statusLabels, type Task } from "../../api/planning";
import { errorMessage } from "../../api/registry";

export function useDependencies(project: string, enabled = true) {
  return useQuery({ queryKey: ["dependencies", project], queryFn: () => organizer.dependencies(project),
    enabled, networkMode: "always", retry: false });
}

export function TaskDependencies({ project, task, tasks, base }: {
  project: string; task: Task; tasks: Task[]; base: string;
}) {
  const query = useDependencies(project);
  const cache = useQueryClient();
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ids = new Set(query.data?.filter((item) => item.taskId === task.id).map((item) => item.prerequisiteId));
  const dependencies = tasks.filter((item) => ids.has(item.id));
  const choices = tasks.filter((item) => item.id !== task.id && !ids.has(item.id));

  async function change(prerequisite: string, enabled: boolean) {
    setBusy(true); setError("");
    try {
      await organizer.setDependency(project, task.id, prerequisite, enabled);
      setChoice("");
      await Promise.all([cache.invalidateQueries({ queryKey: ["dependencies", project] }), cache.invalidateQueries({ queryKey: ["deadlines"] })]);
    } catch (failure) { setError(errorMessage(failure)); } finally { setBusy(false); }
  }

  return <section className="planning-related" aria-labelledby="task-dependencies">
    <div className="planning-related-header"><h3 id="task-dependencies">Dépendances</h3></div>
    {query.isError && <p role="alert" className="error-text">{errorMessage(query.error)}</p>}
    {query.isPending && <p role="status">Chargement…</p>}
    {error && <p role="alert" className="error-text">{error}</p>}
    {query.isSuccess && !dependencies.length && <p className="quiet-text">Aucune tâche préalable.</p>}
    {dependencies.length > 0 && <ul className="hub-list">{dependencies.map((item) => (
      <li className="hub-row" key={item.id}>
        <Link className="hub-row-name" to={`${base}/${item.id}`}><strong>{item.title}</strong><small>{statusLabels[item.status]}</small></Link>
        <button className="button" type="button" disabled={busy} onClick={() => void change(item.id, false)}>Retirer</button>
      </li>
    ))}</ul>}
    {query.isSuccess && choices.length > 0 && <form className="organizer-compact" onSubmit={(event) => {
      event.preventDefault();
      if (choice) void change(choice, true);
    }}>
      <label className="project-field">Tâche préalable
        <select value={choice} onChange={(event) => setChoice(event.target.value)}>
          <option value="">Choisir…</option>
          {choices.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>
      </label>
      <button className="button" type="submit" disabled={busy || !choice}>Ajouter</button>
    </form>}
  </section>;
}
