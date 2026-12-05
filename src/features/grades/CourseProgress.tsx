import { NumberFlowGroup } from "@number-flow/react";
import { AnimatedNumber } from "../../ui/AnimatedNumber";
import { fullPercent, type CourseProgress as Progress } from "../../api/grades";

const percentFormat = { style: "percent", maximumFractionDigits: 2 } as const;
const pointsFormat = { maximumFractionDigits: 4 } as const;
const points = new Intl.NumberFormat("fr-CA", pointsFormat);

export function GradePercent({ units }: { units: number }) {
  return <AnimatedNumber value={units / fullPercent} format={percentFormat} />;
}

function GradePoints({ earned }: { earned: number }) {
  return <AnimatedNumber value={earned / 1_000_000} format={pointsFormat} />;
}

export function WeightedPoints({ earned, weight = fullPercent }: { earned: number; weight?: number }) {
  return <><GradePoints earned={earned} /> / <GradePoints earned={weight * fullPercent} /></>;
}

const formatPoints = (earned: number) => points.format(earned / 1_000_000);

export function CourseProgress({ progress, showLegend = false }: { progress: Progress; showLegend?: boolean }) {
  const { earned, scoredWeight, scoredCount, pendingCount } = progress;
  const maxScored = scoredWeight * fullPercent;
  const remaining = (fullPercent - scoredWeight) * fullPercent;
  const fullScale = fullPercent * fullPercent;
  const segments = [
    { kind: "earned", label: "Points obtenus", value: earned },
    { kind: "lost", label: "Points perdus", value: maxScored - earned },
    { kind: "remaining", label: "Points restant à évaluer", value: remaining },
  ];
  const description = segments.map(({ label, value }) => `${label} ${formatPoints(value)} sur 100`).join(". ");

  return (
    <span className="course-progress">
      <span className="course-progress-total">
        <span>Note cumulée</span>
        {maxScored > 0 ? (
          <span>
            <NumberFlowGroup>
              <strong><GradePoints earned={earned} /> / <GradePoints earned={maxScored} /></strong>
              {" "}(<GradePercent units={fullPercent * earned / maxScored} />)
            </NumberFlowGroup>
          </span>
        ) : <span className="quiet-text">—</span>}
      </span>
      <span className="course-progress-bar" role="img" aria-label={description}>
        {segments.map(({ kind, value }) => value > 0 && (
          <span key={kind} className={`course-progress-${kind}`} style={{ width: `${100 * value / fullScale}%` }} />
        ))}
      </span>
      <span className="course-progress-counts">
        <NumberFlowGroup>
          <AnimatedNumber value={scoredCount} /> {scoredCount === 1 ? "note obtenue" : "notes obtenues"}
          {" · "}<AnimatedNumber value={pendingCount} /> à obtenir
        </NumberFlowGroup>
      </span>
      {showLegend && (
        <span className="course-progress-legend" aria-hidden="true">
          {segments.map(({ kind, label }) => (
            <span key={kind}><span className={`course-progress-${kind}`} />{label}</span>
          ))}
        </span>
      )}
    </span>
  );
}
