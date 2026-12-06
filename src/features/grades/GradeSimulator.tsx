import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Calculator, ChevronDown, Save } from "lucide-react";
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

function SimulatorPercentInput({ id, value, onChange, descriptionId, errorId, placeholder }: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  descriptionId?: string;
  errorId: string;
  placeholder?: string;
}) {
  const invalid = Boolean(value.trim()) && parse(value) === null;
  const description = [descriptionId, invalid ? errorId : undefined].filter(Boolean).join(" ");

  return (
    <div className="simulator-percent-input">
      <input id={id} inputMode="decimal" maxLength={6} value={value} placeholder={placeholder}
        aria-invalid={invalid || undefined} aria-describedby={description || undefined}
        onChange={(event) => onChange(event.target.value)} />
      <span aria-hidden="true">%</span>
    </div>
  );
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
  const errorId = `${id}-percent-error`;
  const pending = grades.filter((grade) => grade.score === null && grade.weight > 0);
  const missingWeight = fullPercent - course.progress.assignedWeight;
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
  const invalidAssumption = assumption.trim() !== "" && common === null;
  const invalidInput = invalid || (target.trim() !== "" && goal === null) || invalidAssumption;
  const canSave = !busy && scenarios.isSuccess && !invalidInput && Boolean(scenarioName.trim()) && !confirmRemoval;
  const needed = goal === null || remaining === 0 ? null : Math.ceil((goal * fullPercent - earned) / remaining);
  const projected = remaining === 0 ? earned : common === null ? null : earned + common * remaining;
  const projectedLetter = projected === null ? undefined : letterFor(letters, projected);
  const goalReached = goal !== null && earned >= goal * fullPercent;
  const goalPossible = needed !== null && needed <= fullPercent;
  const projectedGoalReached = projected !== null && goal !== null && projected >= goal * fullPercent;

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
      <summary>
        <span className="simulator-icon"><Calculator size={18} aria-hidden="true" /></span>
        <span>Simulateur de notes</span>
        <ChevronDown className="simulator-chevron" size={17} aria-hidden="true" />
      </summary>
      <div className="simulator-content">
        <div className="simulator-workspace">
          <div className="simulator-settings">
            <div className="simulator-fields">
              <div className="project-field">
                <label htmlFor={`${id}-target`}>Objectif final (%)</label>
                <SimulatorPercentInput id={`${id}-target`} value={target} errorId={errorId} placeholder="0 à 100"
                  onChange={(value) => { setTarget(value); setLetterGoal(""); }} />
              </div>
              {letters.length > 0 && <div className="project-field">
                <label htmlFor={`${id}-letter`}>Objectif en lettre</label>
                <select id={`${id}-letter`} value={selectedLetter} onChange={(event) => {
                  setLetterGoal(event.target.value);
                  const threshold = letters.find((entry) => entry.label === event.target.value)?.threshold;
                  if (threshold !== undefined) setTarget(percentInput(threshold));
                }}>
                  <option value="">Objectif libre</option>
                  {letters.map((entry) => <option key={entry.label} value={entry.label}>
                    {entry.label} · {percentInput(entry.threshold)} %
                  </option>)}
                </select>
              </div>}
            </div>
            {(remaining > 0 || invalidAssumption) && <div className="project-field">
              <label htmlFor={`${id}-assumption`}>Moyenne supposée sur le reste (%)</label>
              <SimulatorPercentInput id={`${id}-assumption`} value={assumption} errorId={errorId}
                descriptionId={`${id}-assumption-help`} placeholder="Facultatif" onChange={setAssumption} />
              <p className="quiet-text" id={`${id}-assumption-help`}>
                S’applique à la pondération pour laquelle aucune note n’a été saisie.
              </p>
            </div>}
            {invalidInput && <p className="error-text" id={errorId} role="alert">
              Saisis des pourcentages entre 0 et 100, avec deux décimales au maximum.
            </p>}
          </div>
          <div className="simulator-results" aria-live="polite" aria-atomic="true">
            <div className="simulator-result simulator-result-projection">
              <h3>Note finale projetée</h3>
              <div className="simulator-result-value">
                <strong>{invalidInput || projected === null ? "—" : <WeightedPoints earned={projected} />}</strong>
                {!invalidInput && projectedLetter && <span className="simulator-letter">{projectedLetter}</span>}
              </div>
              {!invalidInput && (projected === null ? <p className="quiet-text">Saisis une moyenne pour obtenir une projection.</p> :
                goal !== null && <p className="quiet-text">{projectedGoalReached ? "Objectif atteint avec cette projection." : "Objectif non atteint avec cette projection."}</p>)}
            </div>
            <div className="simulator-result">
              <h3>Moyenne requise sur le reste</h3>
              {invalidInput || goal === null ? <>
                <strong className="simulator-metric">—</strong>
                {!invalidInput && <p className="quiet-text">Saisis un objectif pour calculer la moyenne requise.</p>}
              </> : goalReached ? <strong>Objectif déjà atteint</strong> : goalPossible ? <>
                <strong className="simulator-metric"><GradePercent units={needed} /></strong>
                <p className="quiet-text">Sur les <GradePercent units={remaining} /> de pondération restants.</p>
              </> : <strong>Objectif hors d’atteinte</strong>}
            </div>
          </div>
        </div>
        {pending.length > 0 && <section className="simulator-section" aria-labelledby={`${id}-grades-title`}>
          <h3 id={`${id}-grades-title`}>Notes supposées par évaluation</h3>
          <ul className="simulator-assessments">
            {pending.map((grade) => {
              const inputId = `${id}-grade-${grade.id}`;
              return (
                <li className="project-field" key={grade.id}>
                  <label htmlFor={inputId}>
                    {grade.name}<small className="quiet-text">Pondération <GradePercent units={grade.weight} /></small>
                  </label>
                  <SimulatorPercentInput id={inputId} errorId={errorId} value={individual[grade.id] ?? ""} placeholder="—"
                    onChange={(value) => setIndividual((current) => ({ ...current, [grade.id]: value }))} />
                </li>
              );
            })}
          </ul>
        </section>}
        {missingWeight > 0 && <p className="quiet-text"><GradePercent units={missingWeight} /> de la pondération reste à attribuer.</p>}
        <form className="simulator-section" aria-labelledby={`${id}-scenarios-title`} onSubmit={(event) => {
          event.preventDefault();
          if (!canSave) return;
          removeScenario.reset();
          setStatus("");
          saveScenario.mutate({
            name: scenarioName,
            assumptions: { target: goal, letterGoal: selectedLetter || null, common, individual: individualScores },
          });
        }}>
          <h3 id={`${id}-scenarios-title`}>Scénarios du cours</h3>
          <div className="simulator-fields">
            <div className="project-field">
              <label htmlFor={`${id}-scenario`}>Scénario à ouvrir</label>
              <select id={`${id}-scenario`} value={scenarioId ?? ""} disabled={busy || scenarios.isPending} onChange={(event) => {
                loadScenario(scenarios.data?.find((scenario) => scenario.id === event.target.value));
              }}>
                <option value="">{scenarios.isPending ? "Chargement…" : "Nouveau scénario"}</option>
                {scenarios.data?.map((scenario) => <option key={scenario.id} value={scenario.id}>{scenario.name}</option>)}
              </select>
            </div>
            <div className="project-field">
              <label htmlFor={`${id}-scenario-name`}>Nom du scénario</label>
              <input id={`${id}-scenario-name`} required maxLength={160} value={scenarioName} disabled={busy}
                onChange={(event) => { setScenarioName(event.target.value); setStatus(""); }} />
            </div>
          </div>
          <div className="grades-actions">
            <button className="button button-primary" type="submit" disabled={!canSave}>
              <Save size={15} aria-hidden="true" /> {saveScenario.isPending ? "Enregistrement…" : "Enregistrer le scénario"}
            </button>
            {scenarioId && <button className="button grade-delete" type="button" disabled={busy} onClick={() => {
              setStatus("");
              if (confirmRemoval) removeScenario.mutate(scenarioId);
              else setConfirmRemoval(true);
            }}>{removeScenario.isPending ? "Suppression…" : confirmRemoval ? "Confirmer la suppression" : "Supprimer le scénario"}</button>}
            {confirmRemoval && <button className="button" type="button" disabled={busy}
              onClick={() => setConfirmRemoval(false)}>Annuler</button>}
          </div>
          {status && <p className="quiet-text" role="status">{status}</p>}
          {scenarioError && <p className="error-text" role="alert">{errorMessage(scenarioError)}</p>}
          {scenarios.isError && <button className="button simulator-retry" type="button" disabled={scenarios.isFetching}
            onClick={() => void scenarios.refetch()}>Réessayer le chargement</button>}
        </form>
      </div>
    </details>
  );
}
