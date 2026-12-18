import { useId, useLayoutEffect, useState, type RefObject } from "react";

export type GanttDependency = {
  from: string;
  to: string;
  resolved: boolean;
};

type Point = { x: number; y: number };
type Line = { key: string; path: string; resolved: boolean };

export function dependencyPath(from: Point, to: Point) {
  if (to.x - from.x >= 24) {
    const mid = (from.x + to.x) / 2;
    return `M ${from.x} ${from.y} H ${mid} V ${to.y} H ${to.x}`;
  }
  // Go around the target bar when it starts before, or too close to, the prerequisite's end.
  const lane = to.y + Math.sign(from.y - to.y) * Math.min(18, Math.abs(from.y - to.y) / 2);
  return `M ${from.x} ${from.y} H ${from.x + 10} V ${lane} H ${to.x - 10} V ${to.y} H ${to.x}`;
}

export function GanttDependencyLines({ chart, edges }: {
  chart: RefObject<HTMLDivElement | null>;
  edges: GanttDependency[];
}) {
  const markerId = useId();
  const [lines, setLines] = useState<Line[]>([]);

  useLayoutEffect(() => {
    const root = chart.current;
    if (!root) return;

    const anchors = new Map<string, { start: HTMLElement; end: HTMLElement }>();
    const tracks = root.querySelectorAll<HTMLElement>("[data-gantt-row]");
    for (const track of tracks) {
      const start = track.querySelector<HTMLElement>("[data-gantt-start]");
      const end = track.querySelector<HTMLElement>("[data-gantt-end]");
      if (start && end && track.dataset.ganttRow) anchors.set(track.dataset.ganttRow, { start, end });
    }

    const measure = () => {
      const origin = root.getBoundingClientRect();
      const next: Line[] = [];
      for (const edge of edges) {
        const from = anchors.get(edge.from)?.end.getBoundingClientRect();
        const to = anchors.get(edge.to)?.start.getBoundingClientRect();
        if (!from || !to) continue;
        next.push({
          key: `${edge.from}-${edge.to}`,
          path: dependencyPath(
            { x: from.right - origin.left, y: from.top + from.height / 2 - origin.top },
            { x: to.left - origin.left, y: to.top + to.height / 2 - origin.top },
          ),
          resolved: edge.resolved,
        });
      }
      setLines(next);
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    for (const track of tracks) observer.observe(track);
    return () => observer.disconnect();
  }, [chart, edges]);

  return (
    <svg className="gantt-links" width="100%" height="100%" aria-hidden="true">
      <defs>
        <marker id={markerId} viewBox="0 0 8 8" refX="8" refY="4" markerWidth="7" markerHeight="7"
          orient="auto" markerUnits="userSpaceOnUse">
          <path d="M 0 0 L 8 4 L 0 8 Z" fill="currentColor" />
        </marker>
      </defs>
      {lines.map(line => (
        <path key={line.key} d={line.path} data-resolved={line.resolved} markerEnd={`url(#${markerId})`} />
      ))}
    </svg>
  );
}
