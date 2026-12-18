import { useDateTime } from "../appearance/dateTime";
import { ArrowRight, CalendarDays, ChevronDown, ChevronRight, CornerDownRight, Flag } from "lucide-react";
import { useRef, useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { DependencyBadges, type DependencyCounts } from "../organizer/Dependencies";
import type { Dependency } from "../../api/organizer";
import { statusLabels, type Milestone, type Status, type Task } from "../../api/planning";
import { GanttDependencyLines } from "./GanttDependencyLines";
import { taskHierarchy } from "./taskHierarchy";

const dayMs = 86_400_000;
const readDay = (date: string) => Date.parse(`${date}T00:00:00Z`) / dayMs;
const dayKey = (day: number) => new Date(day * dayMs).toISOString().slice(0, 10);

type TimelineItem = {
  id: string;
  title: string;
  parentId: string | null;
  status: Status;
  start: number | null;
  end: number | null;
  kind: "task" | "milestone";
  inherited?: boolean;
};

type Scale = { start: number; stop: number; ticks: { day: number; label: string }[] };

function axisScale(items: TimelineItem[], formatTick?: (day: number) => string): Scale {
  let first = Infinity;
  let last = -Infinity;
  for (const item of items) {
    for (const day of [item.start, item.end]) {
      if (day === null) continue;
      first = Math.min(first, day);
      last = Math.max(last, day);
    }
  }

  const span = last - first;
  const daily = span <= 10;
  const weekly = !daily && span <= 70;
  const start = Math.max(readDay("0001-01-01"), first - (daily ? 1 : weekly ? 3 : 5));
  const stop = Math.min(readDay("9999-12-31") + 1, daily ? Math.max(last + 2, start + 7) : last + 6);
  const tickFormat = new Intl.DateTimeFormat("fr-CA", {
    timeZone: "UTC",
    ...(daily || weekly ? { day: "numeric", month: "short" }
      : span <= 900 ? { month: "short", year: "numeric" } : { year: "numeric" }),
  });
  const marks: number[] = [];
  if (daily || weekly) {
    const weekday = new Date(start * dayMs).getUTCDay();
    let next = daily ? start : start + (8 - weekday) % 7;
    for (; next < stop; next += daily ? 1 : 7) marks.push(next);
  } else {
    const step = span <= 330 ? 1 : span <= 900 ? 3 : 12 * Math.ceil(span / (365.25 * 9));
    const date = new Date(start * dayMs);
    date.setUTCDate(1);
    if (span > 900) date.setUTCMonth(0);
    while (date.valueOf() < stop * dayMs) {
      if (date.valueOf() >= start * dayMs) marks.push(date.valueOf() / dayMs);
      date.setUTCMonth(date.getUTCMonth() + step);
    }
  }
  return { start, stop, ticks: marks.map(day => ({ day, label: formatTick && (daily || weekly) ? formatTick(day) : tickFormat.format(day * dayMs) })) };
}

function describe(item: TimelineItem, formatDay: (day: number) => string) {
  const { start, end, inherited, kind } = item;
  if (kind === "milestone" && end !== null) return formatDay(end);
  if (start !== null && end !== null) {
    const interval = `${formatDay(start)} → ${formatDay(end)}`;
    if (end < start) return `${interval} · Jalon avant le début`;
    return inherited ? `${interval} · Échéance héritée` : interval;
  }
  if (end !== null) return `Échéance ${formatDay(end)}${inherited ? " · Héritée du jalon" : ""}`;
  if (start !== null) return `Début ${formatDay(start)}`;
  return "Aucune date";
}

export function PlanningGantt({ tasks, milestones, dependencies, relationCounts, allTasks, customOrder, base, search }: {
  tasks?: Task[];
  milestones?: Milestone[];
  dependencies: Dependency[];
  relationCounts: Map<string, DependencyCounts>;
  allTasks: Task[];
  customOrder: boolean;
  base: string;
  search: string;
}) {
  const { dateInZone, formatDate, dateFormat } = useDateTime();
  const chart = useRef<HTMLDivElement>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [showDependencies, setShowDependencies] = useState(true);
  const formatDay = (day: number) => formatDate(dayKey(day));
  const items: TimelineItem[] = tasks
    ? tasks.map(task => ({
        id: task.id,
        title: task.title,
        parentId: task.parentId,
        status: task.status,
        start: task.startDate ? readDay(task.startDate) : null,
        end: task.effectiveDueDate ? readDay(task.effectiveDueDate) : null,
        inherited: task.dueSource === "milestone",
        kind: "task",
      }))
    : (milestones ?? []).map(milestone => ({
        id: milestone.id,
        title: milestone.title,
        parentId: null,
        status: milestone.status,
        start: null,
        end: readDay(milestone.dueDate),
        kind: "milestone",
      }));
  const taskNames = new Map(allTasks.map(task => [task.id, task.title]));
  const prerequisiteIds = new Map<string, string[]>();
  for (const edge of dependencies) {
    if (!taskNames.has(edge.prerequisiteId)) continue;
    const prior = prerequisiteIds.get(edge.taskId) ?? [];
    prior.push(edge.prerequisiteId);
    prerequisiteIds.set(edge.taskId, prior);
  }
  function taskRelations(id: string) {
    const required = prerequisiteIds.get(id) ?? [];
    const counts = relationCounts.get(id);
    return <>
      {counts && <span className="gantt-badges"><DependencyBadges {...counts} /></span>}
      {required.length > 0 && <span className="gantt-row-details">
        Après{required.map(prerequisiteId => <Link className="gantt-dependency" key={prerequisiteId}
          to={link(prerequisiteId)}>{taskNames.get(prerequisiteId)}</Link>)}
      </span>}
    </>;
  }
  const firstDate = (item: TimelineItem) => Math.min(item.start ?? Infinity, item.end ?? Infinity);
  if (!customOrder) items.sort((a, b) => {
    const first = firstDate(a);
    const second = firstDate(b);
    return first === second ? 0 : first - second;
  });
  const rows = taskHierarchy(items, collapsed);
  const dated = items.filter(item => item.start !== null || item.end !== null);
  const scale = dated.length ? axisScale(dated, dateFormat === "local" ? undefined : formatDay) : null;
  const datedById = new Map(dated.map(item => [item.id, item]));
  const visibleIds = new Set(rows.map(({ item }) => item.id));
  const timelineEdges = dependencies.flatMap(({ prerequisiteId, taskId }) => {
    const prerequisite = datedById.get(prerequisiteId);
    const task = datedById.get(taskId);
    if (!prerequisite || !task || !visibleIds.has(prerequisiteId) || !visibleIds.has(taskId)) return [];
    return [{ from: prerequisiteId, to: taskId, resolved: prerequisite.status === "done" || task.status === "done" }];
  });
  const percent = (day: number) => scale ? 100 * (day - scale.start) / (scale.stop - scale.start) : 0;
  const today = readDay(dateInZone(new Date()));
  const todayPosition = scale && today >= scale.start && today < scale.stop ? percent(today + 0.5) : null;
  const link = (id: string) => `${base}/${id}${search}`;

  function toggleChildren(id: string) {
    setCollapsed(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return <>
    {timelineEdges.length > 0 && (
      <div className="gantt-controls">
        <button className="button" type="button" aria-pressed={showDependencies}
          onClick={() => setShowDependencies(visible => !visible)}>
          <ArrowRight size={15} aria-hidden="true" /> Lignes de dépendance
        </button>
        {showDependencies && <div className="gantt-legend">
          <span><i aria-hidden="true" /> En attente</span>
          <span><i data-resolved="true" aria-hidden="true" /> Résolue</span>
        </div>}
      </div>
    )}
    <div className="gantt-scroll" role="region"
      aria-label={tasks ? "Diagramme de Gantt des tâches" : "Diagramme de Gantt des jalons"} tabIndex={0}>
      <div className="gantt-chart" ref={chart} data-timeline={Boolean(scale)}>
        <table className="gantt-table">
          <thead>
            <tr>
              <th scope="col">{tasks ? "Tâche" : "Jalon"}</th>
              {scale && <th scope="col">
                <div className="gantt-period">
                  <span>{formatDay(scale.start)} – {formatDay(scale.stop - 1)}</span>
                  {todayPosition !== null && <span className="gantt-today-label">
                    <CalendarDays size={13} aria-hidden="true" /> Aujourd’hui
                  </span>}
                </div>
                <div className="gantt-axis" aria-hidden="true">
                  {scale.ticks.map(tick => (
                    <span key={tick.day} data-align={percent(tick.day) > 91 ? "end" : undefined}
                      style={{ left: `${percent(tick.day)}%` }}>{tick.label}</span>
                  ))}
                </div>
              </th>}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ item, depth, childCount }) => {
              const label = describe(item, formatDay);
              const parent = item.parentId ? taskNames.get(item.parentId) : undefined;
              const expanded = !collapsed.has(item.id);
              const Chevron = expanded ? ChevronDown : ChevronRight;
              return (
                <tr key={item.id} data-parent={childCount > 0}>
                  <th scope="row">
                    <div className="gantt-row-label" style={{ "--gantt-depth": Math.min(depth, 4) } as CSSProperties}>
                      <div className="gantt-row-heading">
                        {childCount > 0 && <button type="button" className="button gantt-expander"
                          aria-label={`Sous-tâches de ${item.title}`} aria-expanded={expanded}
                          onClick={() => toggleChildren(item.id)}>
                          <Chevron size={14} aria-hidden="true" />
                        </button>}
                        {depth > 0 && !childCount && <CornerDownRight className="gantt-branch" size={14} aria-hidden="true" />}
                        {item.kind === "milestone" && <Flag className="planning-milestone-icon" size={15} aria-hidden="true" />}
                        <Link to={link(item.id)} className="planning-entry-title"
                          aria-label={parent && depth > 0 ? `${item.title}, sous-tâche de ${parent}` : undefined}>{item.title}</Link>
                        {childCount > 0 && <span className="planning-count"
                          aria-label={`${childCount} sous-tâche${childCount > 1 ? "s" : ""}`}>{childCount}</span>}
                      </div>
                      {parent && item.parentId && depth === 0 && <span className="gantt-row-details">
                        Sous-tâche de <Link to={link(item.parentId)}>{parent}</Link>
                      </span>}
                      <span className="gantt-row-details">{label}</span>
                      <span className="gantt-row-status" data-status={item.status}>{statusLabels[item.status]}</span>
                      {taskRelations(item.id)}
                    </div>
                  </th>
                  {scale && <td>
                    <div className="gantt-track" data-gantt-row={item.id} data-status={item.status} aria-hidden="true">
                      {scale.ticks.map(tick => (
                        <span key={tick.day} className="gantt-gridline" style={{ left: `${percent(tick.day)}%` }} />
                      ))}
                      {todayPosition !== null && <span className="gantt-today" style={{ left: `${todayPosition}%` }} />}
                      <TimelineMarks item={item} label={label} percent={percent} />
                    </div>
                  </td>}
                </tr>
              );
            })}
          </tbody>
        </table>
        {showDependencies && timelineEdges.length > 0 && <GanttDependencyLines chart={chart} edges={timelineEdges} />}
      </div>
    </div>
  </>;
}

function TimelineMarks({ item, label, percent }: {
  item: TimelineItem;
  label: string;
  percent: (day: number) => number;
}) {
  const { start, end, kind } = item;
  if (start !== null && end !== null && start <= end) {
    return <span className="gantt-bar" title={label} data-gantt-start data-gantt-end style={{
      left: `${percent(start)}%`,
      width: `${percent(end + 1) - percent(start)}%`,
    }} />;
  }
  return <>
    {start !== null && <span className="gantt-point" data-kind="start" title={label} data-gantt-start
      data-gantt-end={end === null ? "" : undefined}
      style={{ left: `${percent(start + 0.5)}%` }} />}
    {end !== null && <span className="gantt-point" title={label} data-gantt-end
      data-gantt-start={start === null ? "" : undefined}
      data-kind={kind === "milestone" ? "milestone" : start === null ? "due" : "warning"}
      style={{ left: `${percent(end + 0.5)}%` }} />}
  </>;
}
