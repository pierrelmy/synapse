import { useDateTime } from "../appearance/dateTime";
import { CalendarDays } from "lucide-react";
import { Link } from "react-router-dom";
import type { Dependency } from "../../api/organizer";
import { statusLabels, type Milestone, type Status, type Task } from "../../api/planning";

const dayMs = 86_400_000;
const readDay = (date: string) => Date.parse(`${date}T00:00:00Z`) / dayMs;
const dayKey = (day: number) => new Date(day * dayMs).toISOString().slice(0, 10);

type TimelineItem = {
  id: string;
  title: string;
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
  const start = daily ? first - 1 : weekly ? first - 3 : first - 5;
  const stop = daily ? Math.max(last + 2, start + 7) : last + 6;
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

export function PlanningGantt({ tasks, milestones, dependencies, base, search }: {
  tasks?: Task[];
  milestones?: Milestone[];
  dependencies: Dependency[];
  base: string;
  search: string;
}) {
  const { formatDate, dateFormat } = useDateTime();
  const formatDay = (day: number) => formatDate(dayKey(day));
  const items: TimelineItem[] = tasks
    ? tasks.map(task => ({
        id: task.id,
        title: task.title,
        status: task.status,
        start: task.startDate ? readDay(task.startDate) : null,
        end: task.effectiveDueDate ? readDay(task.effectiveDueDate) : null,
        inherited: task.dueSource === "milestone",
        kind: "task",
      }))
    : (milestones ?? []).map(milestone => ({
        id: milestone.id,
        title: milestone.title,
        status: milestone.status,
        start: null,
        end: readDay(milestone.dueDate),
        kind: "milestone",
      }));
  const taskNames = new Map(items.map((item) => [item.id, item.title]));
  function prerequisites(id: string) {
    const required = dependencies.filter((edge) => edge.taskId === id);
    return required.length > 0 && <span className="gantt-row-details">
      Après{required.map((edge) => <Link className="gantt-dependency" key={edge.prerequisiteId}
        to={link(edge.prerequisiteId)}>{taskNames.get(edge.prerequisiteId)}</Link>)}
    </span>;
  }
  const firstDate = (item: TimelineItem) => Math.min(item.start ?? Infinity, item.end ?? Infinity);
  const dated = items.filter(item => item.start !== null || item.end !== null)
    .sort((first, second) => firstDate(first) - firstDate(second));
  const undated = items.filter(item => item.start === null && item.end === null);
  const scale = dated.length ? axisScale(dated, dateFormat === "local" ? undefined : formatDay) : null;
  const percent = (day: number) => scale ? 100 * (day - scale.start) / (scale.stop - scale.start) : 0;
  const link = (id: string) => `${base}/${id}${search}`;

  if (!items.length) {
    return (
      <section className="empty-panel" aria-labelledby="gantt-empty">
        <div className="empty-icon"><CalendarDays size={24} aria-hidden="true" /></div>
        <h3 id="gantt-empty">{tasks ? "Aucune tâche" : "Aucun jalon"}</h3>
        <p>{tasks ? "Ajoute une tâche et une date pour l’afficher sur la chronologie."
          : "Ajoute un jalon pour le placer sur la chronologie."}</p>
      </section>
    );
  }

  return (
    <>
      {scale && (
        <div className="gantt-scroll" role="region" aria-label={tasks ? "Diagramme de Gantt des tâches" : "Diagramme de Gantt des jalons"} tabIndex={0}>
          <table className="gantt-table">
            <thead>
              <tr>
                <th scope="col">{tasks ? "Tâche" : "Jalon"}</th>
                <th scope="col">
                  <span className="gantt-period">{formatDay(scale.start)} – {formatDay(scale.stop - 1)}</span>
                  <div className="gantt-track gantt-axis" aria-hidden="true">
                    {scale.ticks.map(tick => (
                      <span key={tick.day} style={{ left: `${percent(tick.day)}%` }}>{tick.label}</span>
                    ))}
                  </div>
                </th>
              </tr>
            </thead>
            <tbody>
              {dated.map(item => {
                const label = describe(item, formatDay);
                const range = item.start !== null && item.end !== null && item.start <= item.end
                  ? { start: item.start, end: item.end } : null;
                const points: { day: number; kind: string }[] = [];
                if (!range) {
                  if (item.start !== null) points.push({ day: item.start, kind: "start" });
                  if (item.end !== null) points.push({
                    day: item.end,
                    kind: item.kind === "milestone" ? "milestone" : item.start === null ? "due" : "warning",
                  });
                }
                return (
                  <tr key={item.id}>
                    <th scope="row">
                      <Link to={link(item.id)} className="planning-entry-title">{item.title}</Link>
                      <span className="gantt-row-details" title={label}>{label}</span>
                      <span className="gantt-row-status">{statusLabels[item.status]}</span>
                      {prerequisites(item.id)}
                    </th>
                    <td>
                      <div className="gantt-track" data-status={item.status} aria-hidden="true">
                        {scale.ticks.map(tick => (
                          <span key={tick.day} className="gantt-gridline" style={{ left: `${percent(tick.day)}%` }} />
                        ))}
                        {range ? (
                          <span className="gantt-bar" title={label} style={{
                            left: `${percent(range.start)}%`,
                            width: `${percent(range.end + 1) - percent(range.start)}%`,
                          }} />
                        ) : points.map(point => (
                          <span key={point.kind} className="gantt-point" data-kind={point.kind} title={label}
                            style={{ left: `${percent(point.day + 0.5)}%` }} />
                        ))}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {undated.length > 0 && (
        <section className="gantt-undated" aria-labelledby="gantt-undated-title">
          <h3 id="gantt-undated-title">Tâches sans date</h3>
          <ul className="planning-list">
            {undated.map(item => (
              <li className="planning-entry" key={item.id}>
                <div><Link to={link(item.id)} className="planning-entry-title">{item.title}</Link>{prerequisites(item.id)}</div>
                <span className="planning-chip">{statusLabels[item.status]}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
