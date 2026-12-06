import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Calculator } from "lucide-react";
import { useId, useState } from "react";
import { fullPercent, gradeScenarios, type CourseDetail, type GradeScenario, type GradeScenarioInput } from "../../api/grades";
import type { Letter } from "../../api/organizer";
import { errorMessage } from "../../api/registry";
import { letterFor } from "./LetterScale";
import { GradePercent, WeightedPoints } from "./CourseProgress";

function parse(raw: string): number | null {
  const normalized = raw.trim().replace(",", ".");
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(normalized)) return null;
  const units = Math.round(Number(normalized) * 100);
  return units <= fullPercent ? units : null;
}

function percentInput(value: number | null) {
  return value === null ? "" : String(value / 100).replace(".", ",");
}

export function GradeSimulator({ course, grades, letters }: CourseDetail & { letters: Letter[] }) {
  const [target, setTarget] = useState(() => percentInput(course.passThreshold));
  const [letterGoal, setLetterGoal] = useState("");
  const [assumption, setAssumption] = useState("");
  const [individual, setIndividual] = useState<Record<string, string>>({});
  const [open, setOpen] = useState(false);
  const [scenarioId, setScenarioId] = useState<string | null>(null);
  const [scenarioName, setScenarioName] = useState("");
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  const [status, setStatus] = useState("");
  const cache = useQueryClient();
  const scenarioKey = ["grade-scenarios", course.id];
  const scenarios = useQuery({
    queryKey: scenarioKey, queryFn: () => gradeScenarios.list(course.id), enabled: open,
    networkMode: "always", retry: false,
  });
  const saveScenario = useMutation({
    mutationFn: (input: GradeScenarioInput) => gradeScenarios.save(course.id, scenarioId, input),
    networkMode: "always",
    onSuccess: async (saved) => {
      await cache.invalidateQueries({ queryKey: scenarioKey });
      setScenarioId(saved.id);
      setScenarioName(saved.name);
      setStatus("Scénario enregistré.");
    },
  });
  const removeScenario = useMutation({
    mutationFn: (id: string) => gradeScenarios.remove(course.id, id),
    networkMode: "always",
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: scenarioKey });
      setScenarioId(null);
      setScenarioName("");
      setConfirmRemoval(false);
      setStatus("Scénario supprimé.");
    },
  });
  const busy = saveScenario.isPending || removeScenario.isPending;
  const scenarioError = scenarios.error ?? saveScenario.error ?? removeScenario.error;
  const id = useId();
  const pending = grades.filter((grade) => grade.score === null && grade.weight > 0);
  const assigned = course.progress.assignedWeight;
  const missingWeight = fullPercent - assigned;
  let earned = course.progress.earned;
  let remaining = fullPercent - course.progress.scoredWeight;
  let invalid = false;
  const individualScores: Record<string, number> = {};
  for (const grade of pending) {
    const raw = individual[grade.id] ?? "";
    if (!raw.trim()) continue;
    const value = parse(raw);
    if (value === null) { invalid = true; continue; }
    individualScores[grade.id] = value;
    earned += value * grade.weight;
    remaining -= grade.weight;
  }
  const goal = parse(target);
  const common = parse(assumption);
  const selectedLetter = letters.find((letter) => letter.label === letterGoal && letter.threshold === goal)?.label ?? "";
  const invalidInput = invalid || (target.trim() !== "" && goal === null) || (assumption.trim() !== "" && common === null);
  const needed = goal === null || remaining === 0 ? null : Math.ceil((goal * fullPercent - earned) / remaining);
  const projected = remaining === 0 ? earned : common === null ? null : earned + common * remaining;
  const projectedLetter = projected === null ? undefined : letterFor(letters, projected);
  const result = goal === null ? "Indique un objectif pour calculer la note nécessaire."
    : earned >= goal * fullPercent ? "L’objectif est atteint dans ce scénario."
      : needed === null || needed > fullPercent ? "L’objectif est hors d’atteinte dans ce scénario."
        : <>Il faudrait une moyenne de <GradePercent units={needed} /> sur les <GradePercent units={remaining} /> restants.</>;

  function loadScenario(scenario: GradeScenario | undefined) {
    saveScenario.reset();
    removeScenario.reset();
    setStatus("");
    setConfirmRemoval(false);
    setScenarioId(scenario?.id ?? null);
    setScenarioName(scenario?.name ?? "");
    setTarget(percentInput(scenario ? scenario.assumptions.target : course.passThreshold));
    setLetterGoal(scenario?.assumptions.letterGoal ?? "");
    setAssumption(percentInput(scenario?.assumptions.common ?? null));
    setIndividual(Object.fromEntries(Object.entries(scenario?.assumptions.individual ?? {}).map(
      ([gradeId, value]) => [gradeId, percentInput(value)],
    )));
  }

  return (
    <details className="grade-simulator" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary><Calculator size={17} aria-hidden="true" /> Simulateur de notes</summary>
      <div className="simulator-content">
        <div className="grade-percent-fields">
          <label className="project-field" htmlFor={`${id}-target`}>Objectif (%)
            <input id={`${id}-target`} inputMode="decimal" maxLength={6} value={target}
              onChange={(event) => { setTarget(event.target.value); setLetterGoal(""); }} /></label>
          {letters.length > 0 && <label className="project-field">Objectif en lettre
            <select value={selectedLetter} onChange={(event) => {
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
        {invalidInput ? (
          <p className="error-text" role="alert">Saisis des pourcentages entre 0 et 100, avec deux décimales au maximum.</p>
        ) : <div className="simulator-result" aria-live="polite">
          <strong>{projected === null ? result : <>Résultat projeté <WeightedPoints earned={projected} />{projectedLetter && ` · ${projectedLetter}`}</>}</strong>
          {projected !== null && <span className="quiet-text">
            {goal === null ? result : projected >= goal * fullPercent ? "Objectif atteint." : "Objectif non atteint."}
          </span>}
        </div>}
        <form className="simulator-scenarios" onSubmit={(event) => {
          event.preventDefault();
          if (busy || invalidInput || !scenarioName.trim() || confirmRemoval) return;
          removeScenario.reset();
          setStatus("");
          saveScenario.mutate({
            name: scenarioName,
            assumptions: { target: goal, letterGoal: selectedLetter || null, common, individual: individualScores },
          });
        }}>
          <div className="grade-percent-fields">
            <label className="project-field">Scénarios du cours
              <select value={scenarioId ?? ""} disabled={busy || scenarios.isPending} onChange={(event) => {
                loadScenario(scenarios.data?.find((scenario) => scenario.id === event.target.value));
              }}>
                <option value="">Nouveau scénario</option>
                {scenarios.data?.map((scenario) => <option key={scenario.id} value={scenario.id}>{scenario.name}</option>)}
              </select>
            </label>
            <label className="project-field">Nom du scénario
              <input required maxLength={160} value={scenarioName} disabled={busy}
                onChange={(event) => { setScenarioName(event.target.value); setStatus(""); }} />
            </label>
          </div>
          <div className="grades-actions">
            <button className="button" type="submit" disabled={busy || !scenarios.isSuccess || invalidInput || !scenarioName.trim() || confirmRemoval}>
              Enregistrer le scénario
            </button>
            {scenarioId && <button className="button grade-delete" type="button" disabled={busy} onClick={() => {
              setStatus("");
              if (confirmRemoval) removeScenario.mutate(scenarioId);
              else setConfirmRemoval(true);
            }}>{confirmRemoval ? "Confirmer la suppression" : "Supprimer le scénario"}</button>}
            {confirmRemoval && <button className="button" type="button" disabled={busy}
              onClick={() => setConfirmRemoval(false)}>Annuler</button>}
          </div>
          {status && <p className="quiet-text" role="status">{status}</p>}
          {scenarioError && <p className="error-text" role="alert">{errorMessage(scenarioError)}</p>}
        </form>
      </div>
    </details>
  );
}
