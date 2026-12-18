import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from "@headlessui/react";
import { ArrowUpRight, X } from "lucide-react";
import { Link } from "react-router-dom";
import { isStatus, statusLabels, statuses, type Milestone, type Planning, type Status, type Task } from "../../api/planning";
import { errorMessage } from "../../api/registry";
import { useDateTime } from "../appearance/dateTime";
import { indexTaskRelations } from "../organizer/Dependencies";

export function KanbanCardDetails({ item, projectId, search, data, relations, pending, error, onClose, onStatusChange }: {
  item: Task | Milestone;
  projectId: string;
  search: string;
  data: Planning;
  relations: ReturnType<typeof indexTaskRelations>;
  pending: boolean;
  error: Error | null;
  onClose: () => void;
  onStatusChange: (status: Status) => void;
}) {
  const { formatDate } = useDateTime();
  const task = "parentId" in item ? item : undefined;
  const milestone = "taskCount" in item ? item : data.milestones.find(candidate => candidate.id === task?.milestoneId);
  const parent = data.tasks.find(candidate => candidate.id === task?.parentId);
  const related = relations.get(item.id);
  const children = data.tasks.filter(candidate => task ? candidate.parentId === task.id : candidate.milestoneId === item.id);
  const taskLink = (id: string) => `/projets/${projectId}/taches/${id}${task ? search : ""}`;
  const milestoneLink = (id: string) => `/projets/${projectId}/jalons/${id}${task ? "" : search}`;
  const dueDate = task ? task.effectiveDueDate : milestone?.dueDate;

  return (
    <Dialog open onClose={onClose} className="kanban-dialog">
      <DialogBackdrop className="kanban-dialog-backdrop" />
      <div className="kanban-dialog-position">
        <DialogPanel className="kanban-dialog-panel">
          <header className="kanban-dialog-header">
            <DialogTitle className="kanban-dialog-title">{item.title}</DialogTitle>
            <button type="button" className="button kanban-dialog-close" aria-label="Fermer la fiche" onClick={onClose} data-autofocus>
              <X size={18} aria-hidden="true" />
            </button>
          </header>
          <div className="kanban-dialog-body">
            <label className="project-field">Statut
              <select value={item.status} aria-disabled={pending} onChange={event => {
                if (!pending && isStatus(event.target.value)) onStatusChange(event.target.value);
              }}>
                {statuses.map(status => <option key={status} value={status}>{statusLabels[status]}</option>)}
              </select>
            </label>
            {pending && <p className="quiet-text" role="status">Enregistrement…</p>}
            {error && <p className="error-text" role="alert">{errorMessage(error)}</p>}
            <dl className="kanban-dialog-properties">
              {task?.startDate && <div>
                <dt>Début</dt>
                <dd><time dateTime={task.startDate}>{formatDate(task.startDate)}</time></dd>
              </div>}
              <div>
                <dt>{task ? "Échéance" : "Date du jalon"}</dt>
                <dd>{dueDate ? <time dateTime={dueDate}>{formatDate(dueDate)}</time> : "Aucune date"}
                  {task?.dueSource === "milestone" && <span className="planning-chip">Héritée du jalon</span>}
                </dd>
              </div>
              {milestone && task && <div><dt>Jalon</dt><dd><Link to={milestoneLink(milestone.id)}>{milestone.title}</Link></dd></div>}
              {parent && <div><dt>Tâche parente</dt><dd><Link to={taskLink(parent.id)}>{parent.title}</Link></dd></div>}
              {milestone && !task && <div>
                <dt>Progression</dt>
                <dd>{milestone.completedCount} / {milestone.taskCount} tâches terminées</dd>
              </div>}
            </dl>
            {[
              { label: "Bloquée par", items: related?.blockedBy },
              { label: "Bloque", items: related?.blocks },
              { label: task ? "Sous-tâches" : "Tâches rattachées", items: children },
            ].map(group => group.items?.length ? (
              <section className="kanban-dialog-related" key={group.label}>
                <h3>{group.label}</h3>
                <ul>{group.items.map(candidate => (
                  <li key={candidate.id}><Link to={taskLink(candidate.id)}>{candidate.title}</Link>
                    <span className="planning-chip">{statusLabels[candidate.status]}</span></li>
                ))}</ul>
              </section>
            ) : null)}
          </div>
          <footer className="kanban-dialog-footer">
            <Link className="button" to={task ? taskLink(item.id) : milestoneLink(item.id)}>
              Ouvrir la fiche complète <ArrowUpRight size={15} aria-hidden="true" />
            </Link>
          </footer>
        </DialogPanel>
      </div>
    </Dialog>
  );
}
