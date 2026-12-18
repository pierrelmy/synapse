import { Popover, PopoverButton, PopoverPanel } from "@headlessui/react";
import { useRef } from "react";
import { Search, SlidersHorizontal, X } from "lucide-react";
import type { DependencyCounts } from "../organizer/Dependencies";
import { isStatus, statusLabels, statuses, type Milestone, type Task } from "../../api/planning";

const defaults = {
  recherche: "",
  statut: "",
  jalonVue: "",
  blocage: "",
  tri: "",
  groupe: "",
};

export type TaskViewOption = keyof typeof defaults;

export function readTaskViewOptions(parameters: URLSearchParams) {
  const status = parameters.get("statut");
  const blockage = parameters.get("blocage");
  const sort = parameters.get("tri");
  const grouping = parameters.get("groupe");
  return {
    recherche: parameters.get("recherche") ?? "",
    statut: isStatus(status) ? status : "",
    jalonVue: parameters.get("jalonVue") ?? "",
    blocage: blockage === "blocked" || blockage === "blocking" ? blockage : "",
    tri: sort === "date" || sort === "title" ? sort : "",
    groupe: grouping === "status" || grouping === "milestone" || grouping === "flat" ? grouping : "",
  } as const;
}

type Options = ReturnType<typeof readTaskViewOptions>;
export const taskViewKeys = Object.keys(defaults) as TaskViewOption[];
export const taskFilterKeys = ["recherche", "statut", "jalonVue", "blocage"] as const;
export const hasTaskFilters = (options: Options) =>
  Boolean(options.recherche.trim() || options.statut || options.jalonVue || options.blocage);

export function visibleTasks(tasks: Task[], options: Options, counts: Map<string, DependencyCounts>) {
  const searchable = (value: string) => value.toLocaleLowerCase("fr").normalize("NFD").replace(/\p{M}/gu, "");
  const term = searchable(options.recherche.trim());
  const visible = tasks.filter(task => {
    const relations = counts.get(task.id);
    return (!term || searchable(task.title).includes(term)) &&
      (!options.statut || task.status === options.statut) &&
      (!options.jalonVue || (task.milestoneId ?? "none") === options.jalonVue) &&
      (!options.blocage || (options.blocage === "blocked" ? relations?.blockedBy : relations?.blocks));
  });
  const compareTitle = (a: Task, b: Task) => a.title.localeCompare(b.title, "fr", { numeric: true });
  if (options.tri === "title") visible.sort(compareTitle);
  if (options.tri === "date") visible.sort((a, b) => {
    if (a.effectiveDueDate && b.effectiveDueDate) return a.effectiveDueDate.localeCompare(b.effectiveDueDate) || compareTitle(a, b);
    return Number(!a.effectiveDueDate) - Number(!b.effectiveDueDate) || compareTitle(a, b);
  });
  return visible;
}

export function TaskViewOptions({ options, milestones, allowGrouping, dependenciesReady, update, reset }: {
  options: Options;
  milestones: Milestone[];
  allowGrouping: boolean;
  dependenciesReady: boolean;
  update: (key: TaskViewOption, value: string) => void;
  reset: () => void;
}) {
  const searchInput = useRef<HTMLInputElement>(null);
  const active = Object.entries(options).filter(([key, value]) => key !== "recherche" && (key !== "groupe" || allowGrouping) && value).length;
  const missingMilestone = options.jalonVue && options.jalonVue !== "none" && !milestones.some(item => item.id === options.jalonVue);

  return <>
    <div className="planning-search">
      <Search size={16} aria-hidden="true" />
      <input ref={searchInput} type="search" aria-label="Rechercher une tâche" placeholder="Rechercher une tâche"
        value={options.recherche} onChange={event => update("recherche", event.target.value)} />
      {options.recherche && <button className="button" type="button" aria-label="Effacer la recherche"
        onClick={() => {
          searchInput.current?.focus();
          update("recherche", "");
        }}><X size={15} aria-hidden="true" /></button>}
    </div>
    <Popover className="planning-options">
      <PopoverButton className="button">
        <SlidersHorizontal size={15} aria-hidden="true" /> Affichage
        {active > 0 && <span className="planning-count" aria-label={`${active} options actives`}>{active}</span>}
      </PopoverButton>
      <PopoverPanel className="planning-options-panel">
        <label className="project-field">Statut
          <select value={options.statut} onChange={event => update("statut", event.target.value)}>
            <option value="">Tous les statuts</option>
            {statuses.map((status) => <option key={status} value={status}>{statusLabels[status]}</option>)}
          </select>
        </label>
        <label className="project-field">Jalon
          <select value={options.jalonVue} onChange={event => update("jalonVue", event.target.value)}>
            <option value="">Tous les jalons</option>
            <option value="none">Sans jalon</option>
            {missingMilestone && <option value={options.jalonVue}>Jalon indisponible</option>}
            {milestones.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select>
        </label>
        <label className="project-field">Dépendances
          <select value={options.blocage} onChange={event => update("blocage", event.target.value)}>
            <option value="">Toutes les tâches</option>
            <option value="blocked" disabled={!dependenciesReady}>Tâches bloquées</option>
            <option value="blocking" disabled={!dependenciesReady}>Tâches qui en bloquent d’autres</option>
          </select>
        </label>
        <label className="project-field">Trier par
          <select value={options.tri} onChange={event => update("tri", event.target.value)}>
            <option value="">Ordre de la vue</option>
            <option value="date">Échéance croissante</option>
            <option value="title">Titre (A à Z)</option>
          </select>
        </label>
        {allowGrouping && <label className="project-field">Regrouper par
          <select value={options.groupe} onChange={event => update("groupe", event.target.value)}>
            <option value="">Tâches parentes</option>
            <option value="status">Statut</option>
            <option value="milestone">Jalon</option>
            <option value="flat">Aucun regroupement</option>
          </select>
        </label>}
        {(active > 0 || options.recherche) && <button className="button" type="button" onClick={reset}>Réinitialiser</button>}
      </PopoverPanel>
    </Popover>
  </>;
}
