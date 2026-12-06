import { DateInput, TimeInput } from "../../ui/DateTimeInput";
import { useQuery } from "@tanstack/react-query";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { assessmentLabels, fullPercent, isAssessmentKind, type AssessmentKind, type AssessmentChange, type Course, type CourseInput, type Grade, type GradeInput, type GradePoints, type Target } from "../../api/grades";
import { planning } from "../../api/planning";
import { errorMessage, registry } from "../../api/registry";
import { useDateTime } from "../appearance/dateTime";

const scoreError = "Saisis un pourcentage ou une note sur un maximum, comme 17/20.";
const percentError = "Saisis un pourcentage entre 0 et 100, avec au plus deux décimales.";

function percentInput(value: number | null | undefined) {
  return value == null ? "" : String(value / 100).replace(".", ",");
}

function parsePercent(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const [whole, fraction = ""] = trimmed.split(/[.,]/);
  const units = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!/^\d{1,3}([.,]\d{1,2})?$/.test(trimmed) || units > fullPercent) throw new Error(percentError);
  return units;
}

function parseScore(value: string): { score: number | null; points: GradePoints | null } {
  if (!value.includes("/")) return { score: parsePercent(value.trim().replace(/%$/, "")), points: null };
  const parts = value.split("/").map((part) => part.trim());
  if (parts.length !== 2 || parts.some((part) => !/^\d{1,5}([.,]\d{1,2})?$/.test(part))) throw new Error(scoreError);
  const [earned, max] = parts.map((part) => Math.round(Number(part.replace(",", ".")) * 100));
  if (max < 1 || max > 1_000_000 || earned > max) throw new Error(scoreError);
  return { score: null, points: { earned, max } };
}

export function formatScorePoints(points: GradePoints) {
  return `${percentInput(points.earned)} / ${percentInput(points.max)}`;
}

function GradeForm({
  title, initialName, children, onSave, onCancel, focusName = true,
}: {
  title: string;
  initialName?: string;
  focusName?: boolean;
  children: ReactNode;
  onSave: (name: string) => Promise<void>;
  onCancel: () => void;
}) {
  const nameId = useId();
  const [name, setName] = useState(initialName ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onSave(name);
    } catch (error) {
      setError(error instanceof Error && [percentError, scoreError].includes(error.message) ? error.message : errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="project-form grades-form" onSubmit={(event) => void submit(event)}>
      <h2>{title}</h2>
      <fieldset disabled={busy}>
        <div className="project-field">
          <label htmlFor={nameId}>Nom</label>
          <input id={nameId} autoFocus={focusName} required maxLength={160} value={name}
            onChange={(event) => setName(event.target.value)} />
        </div>
        {children}
      </fieldset>
      {error && <p role="alert" className="error-text">{error}</p>}
      <div className="form-actions">
        <button type="button" className="button" onClick={onCancel} disabled={busy}>Annuler</button>
        <button className="button button-primary" disabled={busy}>{busy ? "Enregistrement…" : "Enregistrer"}</button>
      </div>
    </form>
  );
}

function PercentField({
  label, value, setValue, required = false,
}: { label: string; value: string; setValue: (value: string) => void; required?: boolean }) {
  const id = useId();
  return (
    <div className="project-field">
      <label htmlFor={id}>{label}{!required && <span>Facultatif</span>}</label>
      <input id={id} inputMode="decimal" maxLength={6} required={required} value={value}
        onChange={(event) => setValue(event.target.value)} />
    </div>
  );
}

export function CourseForm({ course, onSave, onCancel }: {
  course?: Course; onSave: (input: CourseInput) => Promise<void>; onCancel: () => void;
}) {
  const [threshold, setThreshold] = useState(percentInput(course?.passThreshold));
  return (
    <GradeForm title={course ? "Modifier le cours" : "Nouveau cours"} initialName={course?.name}
      onSave={(name) => onSave({ name, passThreshold: parsePercent(threshold) })} onCancel={onCancel}>
      <PercentField label="Seuil de passage (%)" value={threshold} setValue={setThreshold} />
    </GradeForm>
  );
}

function LinkFields({ projectId, target, grade, setProject, setTarget }: {
  projectId: string; target: Target | null; grade?: Grade;
  setProject: (id: string) => void; setTarget: (target: Target) => void;
}) {
  const projectField = useId();
  const itemField = useId();
  const projects = useQuery({
    queryKey: ["grade-link-projects"], queryFn: registry.list, networkMode: "always", retry: false,
  });
  const items = useQuery({
    queryKey: ["planning", projectId], queryFn: () => planning.get(projectId),
    enabled: Boolean(projectId), networkMode: "always", retry: false,
  });

  const original = grade?.link;
  const choices: { target: Target; title: string }[] = [
    ...((items.data?.milestones ?? []).map(({ id, title }) => ({ target: { kind: "milestone" as const, id }, title }))),
    ...((items.data?.tasks ?? []).map(({ id, title }) => ({ target: { kind: "task" as const, id }, title }))),
  ];
  if (original && original.kind !== "project" && original.projectId === projectId &&
      !choices.some(({ target }) => target.id === original.id && target.kind === original.kind)) {
    choices.push({ target: original, title: original.title });
  }
  const optionValue = ({ kind, id }: Target) => `${kind}:${id}`;

  return (
    <div className="grade-links">
      <div className="project-field">
        <label htmlFor={projectField}>Projet associé <span>Facultatif</span></label>
        <select id={projectField} value={projectId} onChange={(event) => setProject(event.target.value)}>
          <option value="">Aucun lien</option>
          {(projects.data ?? []).map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
          {projectId && !projects.data?.some(({ id }) => id === projectId) &&
            <option value={projectId}>Projet associé</option>}
        </select>
        {projects.isError && <p className="error-text" role="alert">{errorMessage(projects.error)}{" "}
          <button type="button" className="button" onClick={() => void projects.refetch()}>Réessayer</button></p>}
      </div>
      {projectId && target && (
        <div className="project-field">
          <label htmlFor={itemField}>Élément lié</label>
          <select id={itemField} value={optionValue(target)} onChange={(event) => {
            const found = choices.find(({ target }) => optionValue(target) === event.target.value);
            setTarget(found?.target ?? { kind: "project", id: projectId });
          }}>
            <option value={optionValue({ kind: "project", id: projectId })}>Projet entier</option>
            {(["milestone", "task"] as const).map((kind) => {
              const group = choices.filter(({ target }) => target.kind === kind);
              return group.length > 0 && (
                <optgroup label={kind === "milestone" ? "Jalons" : "Tâches"} key={kind}>
                  {group.map(({ target, title }) => (
                    <option key={optionValue(target)} value={optionValue(target)}>{title}</option>
                  ))}
                </optgroup>
              );
            })}
          </select>
          {items.isLoading && <p role="status">Chargement des jalons et tâches…</p>}
          {items.isError && <p className="error-text" role="alert">{errorMessage(items.error)}{" "}
            <button type="button" className="button" onClick={() => void items.refetch()}>Réessayer</button></p>}
        </div>
      )}
    </div>
  );
}

export function AssessmentForm({ grade, focusResult, onSave, onCancel }: {
  grade?: Grade; focusResult?: boolean;
  onSave: (input: GradeInput, change?: AssessmentChange) => Promise<void>; onCancel: () => void;
}) {
  const { timeZone, formatTime } = useDateTime();
  const dateId = useId();
  const [showInCalendar, setShowInCalendar] = useState(Boolean(grade?.assessment));
  const [kind, setKind] = useState<AssessmentKind>(grade?.assessment?.kind ?? "exam");
  const [startTime, setStartTime] = useState(grade?.assessment?.startTime ?? "");
  const [reminder, setReminder] = useState(grade?.assessment?.reminderHours?.toString() ?? "");
  const assessmentZone = grade?.assessment?.timeZone ?? timeZone;
  const [date, setDate] = useState(grade?.date ?? "");
  const [score, setScore] = useState(grade?.points ? formatScorePoints(grade.points) : percentInput(grade?.score));
  const [weight, setWeight] = useState(percentInput(grade?.weight));
  const [projectId, setProjectId] = useState(grade?.link?.projectId ?? "");
  const [target, setTarget] = useState<Target | null>(grade?.link ? { kind: grade.link.kind, id: grade.link.id } : null);
  return (
    <GradeForm title={grade ? "Modifier l’évaluation" : "Nouvelle évaluation"} initialName={grade?.name} onCancel={onCancel}
      focusName={!focusResult}
      onSave={(name) => {
        const parsedWeight = parsePercent(weight);
        if (parsedWeight === null) throw new Error(percentError);
        const change: AssessmentChange | undefined = showInCalendar ? {
          action: "set", assessment: { kind, startTime: startTime || null, timeZone: assessmentZone,
            reminderHours: reminder ? Number(reminder) : null },
        } : grade?.assessment ? { action: "remove" } : undefined;
        return onSave({ name, date: date || null, ...parseScore(score), weight: parsedWeight, target }, change);
      }}>
      <div className="grade-percent-fields">
        <label className="project-field">Résultat (% ou points, facultatif)
          <input autoFocus={focusResult} maxLength={32} value={score} placeholder="85 ou 17/20" onChange={(event) => setScore(event.target.value)} />
        </label>
        <PercentField label="Pondération (%)" value={weight} setValue={setWeight} required />
      </div>
      <label className="grade-calendar-toggle">
        <input type="checkbox" checked={showInCalendar}
          onChange={(event) => setShowInCalendar(event.target.checked)} />
        Afficher au calendrier
      </label>
      <div className="grade-percent-fields">
        {showInCalendar && <label className="project-field">Type au calendrier
          <select value={kind} onChange={(event) => {
            if (isAssessmentKind(event.target.value)) setKind(event.target.value);
          }}>
            {Object.entries(assessmentLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>}
        <div className="project-field">
          <label htmlFor={dateId}>Date {!showInCalendar && <span>Facultatif</span>}</label>
          <div className="grade-date-field">
            <DateInput id={dateId} required={showInCalendar} value={date} onChange={setDate} />
            {!showInCalendar && date && <button className="button" type="button" onClick={() => setDate("")}>Effacer la date</button>}
          </div>
        </div>
      </div>
      {showInCalendar && <div className="grade-percent-fields">
        <label className="project-field">Heure (facultative)
          <TimeInput value={startTime} onChange={setStartTime} />
          <small className="quiet-text">{assessmentZone}</small>
        </label>
        <label className="project-field">Rappel
          <select value={reminder} onChange={(event) => setReminder(event.target.value)}>
            <option value="">Aucun</option>
            <option value="1">1 heure avant</option>
            <option value="24">24 heures avant</option>
            <option value="48">48 heures avant</option>
            <option value="168">168 heures avant</option>
          </select>
          {!startTime && <small className="quiet-text">Calculé à partir de {formatTime(9 * 60)} le jour de l’évaluation.</small>}
        </label>
      </div>}
      <LinkFields projectId={projectId} target={target} grade={grade} setTarget={setTarget} setProject={(id) => {
        setProjectId(id);
        setTarget(id ? { kind: "project", id } : null);
      }} />
    </GradeForm>
  );
}
