import { Calculator } from "lucide-react";
import { useId, useState } from "react";
import { fullPercent, type CourseDetail } from "../../api/grades";
import type { Letter } from "../../api/organizer";
import { letterFor } from "./LetterScale";
import { GradePercent, WeightedPoints } from "./CourseProgress";

function parse(raw: string): number | null {
  const normalized = raw.trim().replace(",", ".");
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(normalized)) return null;
  const units = Math.round(Number(normalized) * 100);
  return units <= fullPercent ? units : null;
}

export function GradeSimulator({ course, grades, letters }: CourseDetail & { letters: Letter[] }) {
  const [target, setTarget] = useState(course.passThreshold === null ? "" : String(course.passThreshold / 100).replace(".", ","));
  const [letterGoal, setLetterGoal] = useState("");
  const [assumption, setAssumption] = useState("");
  const [individual, setIndividual] = useState<Record<string, string>>({});
  const id = useId();
  const pending = grades.filter((grade) => grade.score === null && grade.weight > 0);
  const assigned = course.progress.assignedWeight;
  const missingWeight = fullPercent - assigned;
  let earned = course.progress.earned;
  let remaining = fullPercent - course.progress.scoredWeight;
  let invalid = false;
  for (const grade of pending) {
    const raw = individual[grade.id] ?? "";
    if (!raw.trim()) continue;
    const value = parse(raw);
    if (value === null) { invalid = true; continue; }
    earned += value * grade.weight;
    remaining -= grade.weight;
  }
  const goal = parse(target);
  const common = parse(assumption);
  const needed = goal === null || remaining === 0 ? null : Math.ceil((goal * fullPercent - earned) / remaining);
  const projected = remaining === 0 ? earned : common === null ? null : earned + common * remaining;
  const projectedLetter = projected === null ? undefined : letterFor(letters, projected);
  const result = goal === null ? "Indique un objectif pour calculer la note nécessaire."
    : earned >= goal * fullPercent ? "L’objectif est atteint dans ce scénario."
      : needed === null || needed > fullPercent ? "L’objectif est hors d’atteinte dans ce scénario."
        : <>Il faudrait une moyenne de <GradePercent units={needed} /> sur les <GradePercent units={remaining} /> restants.</>;
  return (
    <details className="grade-simulator">
      <summary><Calculator size={17} aria-hidden="true" /> Simulateur de notes</summary>
      <div className="simulator-content">
        <div className="grade-percent-fields">
          <label className="project-field" htmlFor={`${id}-target`}>Objectif (%)
            <input id={`${id}-target`} inputMode="decimal" maxLength={6} value={target}
              onChange={(event) => { setTarget(event.target.value); setLetterGoal(""); }} /></label>
          {letters.length > 0 && <label className="project-field">Objectif en lettre
            <select value={letterGoal} onChange={(event) => {
              setLetterGoal(event.target.value);
              const threshold = letters.find((entry) => entry.label === event.target.value)?.threshold;
              if (threshold !== undefined) setTarget(String(threshold / 100));
            }}>
              <option value="">Objectif libre</option>
              {letters.map((entry) => <option key={entry.label} value={entry.label}>{entry.label}</option>)}
            </select>
          </label>}
          {remaining > 0 && <label className="project-field" htmlFor={`${id}-assumption`}>Résultat supposé sur le reste (%)
            <input id={`${id}-assumption`} inputMode="decimal" maxLength={6} value={assumption}
              onChange={(event) => setAssumption(event.target.value)} /></label>}
        </div>
        {pending.length > 0 && <div className="grade-percent-fields">
          {pending.map((grade) => (
            <label className="project-field" key={grade.id}>{grade.name} · <GradePercent units={grade.weight} />
              <input aria-label={`Résultat supposé pour ${grade.name}`} inputMode="decimal" maxLength={6}
                value={individual[grade.id] ?? ""} onChange={(event) => {
                  const value = event.target.value;
                  setIndividual((current) => ({ ...current, [grade.id]: value }));
                }} />
            </label>
          ))}
        </div>}
        {missingWeight > 0 && <p className="quiet-text"><GradePercent units={missingWeight} /> de la pondération reste à attribuer.</p>}
        {(invalid || (target.trim() && goal === null) || (assumption.trim() && common === null)) ? (
          <p className="error-text" role="alert">Saisis des pourcentages entre 0 et 100, avec deux décimales au maximum.</p>
        ) : <div className="simulator-result" aria-live="polite">
          <strong>{projected === null ? result : <>Résultat projeté <WeightedPoints earned={projected} />{projectedLetter && ` · ${projectedLetter}`}</>}</strong>
          {projected !== null && <span className="quiet-text">
            {goal === null ? result : projected >= goal * fullPercent ? "Objectif atteint." : "Objectif non atteint."}
          </span>}
        </div>}
      </div>
    </details>
  );
}
