import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, ChevronRight, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  assessmentLabels, fullPercent, gradesRegistry, type CourseSummary as Summary, type CourseDetail, type Grade, type GradeLink,
} from "../../api/grades";
import { errorMessage } from "../../api/registry";
import { isGradeSortOrder, viewPreferences, type GradeSortOrder } from "../../api/viewPreferences";
import { PageHeading } from "../../ui/PageHeading";
import { minutesFromTime, useDateTime } from "../appearance/dateTime";
import { BackLink } from "../projects/ProjectNavigation";
import { CourseProgress, GradePercent, WeightedPoints } from "./CourseProgress";
import { CourseMeetings } from "./CourseMeetings";
import { LetterScale, letterFor, useLetterScale } from "./LetterScale";
import { AssessmentForm, CourseForm, formatScorePoints } from "./GradeForms";
import { GradeSimulator } from "./GradeSimulator";
import "./grades.css";

const coursesKey = ["courses"];
const detailKey = (id: string) => ["course", id];
const gradeNameOrder = new Intl.Collator("fr-CA", { sensitivity: "base", numeric: true });

type GradeSortField = "name" | "score" | "date" | "weight";
type GradeSort = { value: GradeSortOrder; label: string; field: GradeSortField; direction: 1 | -1 };
const gradeSortOptions: GradeSort[] = [
  { value: "name-asc", label: "Nom (A à Z)", field: "name", direction: 1 },
  { value: "name-desc", label: "Nom (Z à A)", field: "name", direction: -1 },
  { value: "score-desc", label: "Résultat décroissant", field: "score", direction: -1 },
  { value: "score-asc", label: "Résultat croissant", field: "score", direction: 1 },
  { value: "date-desc", label: "Date (plus récente d’abord)", field: "date", direction: -1 },
  { value: "date-asc", label: "Date (plus ancienne d’abord)", field: "date", direction: 1 },
  { value: "weight-desc", label: "Pondération décroissante", field: "weight", direction: -1 },
  { value: "weight-asc", label: "Pondération croissante", field: "weight", direction: 1 },
];

function compareGrades(a: Grade, b: Grade, { field, direction }: GradeSort): number {
  if (field === "name") return direction * gradeNameOrder.compare(a.name, b.name);
  const first = a[field];
  const second = b[field];
  if (first === second) return gradeNameOrder.compare(a.name, b.name);
  if (first === null) return 1;
  if (second === null) return -1;
  return direction * (first < second ? -1 : 1);
}

function ReadError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="read-error">
      <p role="alert">{errorMessage(error)}</p>
      <button className="button" type="button" onClick={retry}>Réessayer</button>
    </div>
  );
}

export function Grades() {
  const navigate = useNavigate();
  const cache = useQueryClient();
  const [creating, setCreating] = useState(false);
  const query = useQuery({
    queryKey: coursesKey, queryFn: gradesRegistry.list, networkMode: "always", retry: false,
  });

  return (
    <>
      <PageHeading title="Cours">
        {!creating && <button className="button button-primary" type="button" onClick={() => setCreating(true)}>
          <Plus size={15} aria-hidden="true" /> Nouveau cours
        </button>}
      </PageHeading>
      {creating && <CourseForm onCancel={() => setCreating(false)} onSave={async (input) => {
        const course = await gradesRegistry.saveCourse(null, input);
        await Promise.all([
          cache.invalidateQueries({ queryKey: coursesKey }),
          cache.invalidateQueries({ queryKey: ["sessions"] }),
        ]);
        navigate(`/notes/${course.id}`);
      }} />}
      {query.isPending && <p role="status" className="quiet-text">Chargement des cours…</p>}
      {query.isError && <ReadError error={query.error} retry={() => void query.refetch()} />}
      {query.data && (query.data.length > 0 ? (
        <ul className="course-list" aria-label="Cours">
          {query.data.map((course) => (
            <li key={course.id}>
              <Link className="project-row course-row" to={`/notes/${course.id}`}>
                <span className="course-row-heading">
                  <span className="project-icon"><BookOpen size={17} aria-hidden="true" /></span>
                  <span className="course-row-name">
                    <strong>{course.name}</strong>
                    {course.passThreshold !== null && <span className="quiet-text course-list-threshold">
                      Seuil de passage <GradePercent units={course.passThreshold} />
                    </span>}
                  </span>
                  <ChevronRight size={16} aria-hidden="true" />
                </span>
                <CourseProgress progress={course.progress} />
              </Link>
            </li>
          ))}
        </ul>
      ) : !creating && (
        <div className="empty-panel">
          <span className="empty-icon"><BookOpen size={24} aria-hidden="true" /></span>
          <h2>Aucun cours</h2>
          <p>Ajoute un cours pour y inscrire tes notes.</p>
        </div>
      ))}
    </>
  );
}

type Editor = "course" | "new-assessment" | Grade;
type Removal = { kind: "course" | "grade"; id: string; name: string };

export function CoursePage() {
  const { courseId = "" } = useParams();
  return <CourseLoader key={courseId} id={courseId} />;
}

function CourseLoader({ id }: { id: string }) {
  const query = useQuery({
    queryKey: detailKey(id), queryFn: () => gradesRegistry.get(id), networkMode: "always", retry: false,
  });

  return (
    <>
      <BackLink to="/notes" label="Tous les cours" />
      {!query.data && <PageHeading title="Cours" />}
      {query.isPending && <p className="quiet-text" role="status">Chargement du cours…</p>}
      {query.isError && <ReadError error={query.error} retry={() => void query.refetch()} />}
      {query.data && <CourseContent detail={query.data} />}
    </>
  );
}

function CourseContent({ detail: { course, grades } }: { detail: CourseDetail }) {
  const { formatDate, formatTime } = useDateTime();
  const cache = useQueryClient();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [localEditor, setLocalEditor] = useState<Editor | null>(null);
  const assessmentId = params.get("evaluation");
  const editor = localEditor ?? grades.find((grade) => grade.id === assessmentId) ?? null;
  function setEditor(next: Editor | null) {
    if (assessmentId) {
      const nextParams = new URLSearchParams(params);
      nextParams.delete("evaluation");
      setParams(nextParams, { replace: true });
    }
    setLocalEditor(next);
  }
  const scales = useLetterScale(course.id);
  const letters = scales.data ?? [];
  const finalLetter = course.progress.scoredWeight === fullPercent ? letterFor(letters, course.progress.earned) : undefined;
  const [removal, setRemoval] = useState<Removal | null>(null);
  const sortKey = ["grade-sort", course.id];
  const savedSort = useQuery({
    queryKey: sortKey, queryFn: () => viewPreferences.gradeSort(course.id), networkMode: "always", staleTime: Infinity, retry: false,
  });
  const updateSort = useMutation({
    mutationFn: (sort: GradeSortOrder) => viewPreferences.setGradeSort(course.id, sort),
    networkMode: "always",
    onSuccess: (sort) => cache.setQueryData(sortKey, sort),
  });
  const sortId = useId();
  const sortValue = updateSort.isPending ? updateSort.variables : savedSort.data;
  const sort = gradeSortOptions.find((option) => option.value === sortValue) ?? gradeSortOptions[0];
  const sortError = updateSort.error ?? savedSort.error;
  const sortedGrades = [...grades].sort((a, b) => compareGrades(a, b, sort));

  async function refreshCourse() {
    await Promise.all([
      cache.invalidateQueries({ queryKey: detailKey(course.id) }),
      cache.invalidateQueries({ queryKey: coursesKey }),
      cache.invalidateQueries({ queryKey: ["calendar"] }),
      cache.invalidateQueries({ queryKey: ["session-report"] }),
      cache.invalidateQueries({ queryKey: ["search"] }),
    ]);
  }

  const editingGrade = typeof editor === "object" && editor !== null ? editor : undefined;

  return (
    <>
      <PageHeading title={course.name}>
        <div className="grades-actions">
          <button className="button" type="button" onClick={() => setEditor("course")} disabled={Boolean(editor)}>
            <Pencil size={15} aria-hidden="true" /> Modifier le cours
          </button>
          <button className="button grade-icon-button grade-delete" type="button" disabled={Boolean(editor)}
            aria-label="Supprimer le cours" title="Supprimer le cours"
            onClick={() => setRemoval({ kind: "course", id: course.id, name: course.name })}>
            <Trash2 size={16} aria-hidden="true" />
          </button>
        </div>
      </PageHeading>
      <CourseSummary course={course} letter={finalLetter} />
      {scales.isError && <p className="error-text" role="alert">{errorMessage(scales.error)}</p>}
      {scales.isSuccess && <LetterScale course={course.id} letters={letters} />}
      <GradeSimulator key={course.passThreshold ?? "unset"} course={course} grades={grades} letters={letters} />
      {editor === "course" && <CourseForm course={course} onCancel={() => setEditor(null)}
        onSave={async (input) => {
          await gradesRegistry.saveCourse(course.id, input);
          await Promise.all([
            refreshCourse(),
            cache.invalidateQueries({ queryKey: ["sessions"] }),
          ]);
          setEditor(null);
        }} />}

      <CourseMeetings key={course.id} course={course.id} />
      <section className="course-grades" aria-labelledby="course-grades-title">
        <div className="course-grades-heading">
          <h2 id="course-grades-title">Évaluations du cours</h2>
          <div className="grades-actions">
            {grades.length > 1 && <div className="project-field grade-sort">
              <label htmlFor={sortId}>Trier par</label>
              <select id={sortId} value={sort.value} disabled={savedSort.isFetching || updateSort.isPending}
                onChange={(event) => {
                  const value = event.target.value;
                  if (isGradeSortOrder(value)) updateSort.mutate(value);
                }}>
                {gradeSortOptions.map(({ label, value }) => <option key={value} value={value}>{label}</option>)}
              </select>
            </div>}
            <button className="button button-primary" type="button" disabled={Boolean(editor)}
              onClick={() => setEditor("new-assessment")}><Plus size={15} aria-hidden="true" /> Ajouter une évaluation</button>
          </div>
        </div>
        {grades.length > 1 && sortError && <p className="error-text" role="alert">{errorMessage(sortError)}</p>}
        {(editor === "new-assessment" || editingGrade) && <AssessmentForm
          key={editingGrade?.id ?? "new-assessment"} grade={editingGrade}
          focusResult={Boolean(assessmentId && editingGrade?.id === assessmentId)}
          onCancel={() => setEditor(null)} onSave={async (input, change) => {
            const route = window.location.hash;
            await gradesRegistry.saveGrade(course.id, editingGrade?.id ?? null, input, change);
            await refreshCourse();
            if (window.location.hash === route) setEditor(null);
          }} />}
        {grades.length === 0 ? <p className="quiet-text">Aucune évaluation pour ce cours.</p> : (
          <ul className="project-list grade-list">
            {sortedGrades.map((grade) => (
              <li key={grade.id} className="grade-row">
                <div className="grade-row-name">
                  <strong>{grade.name}</strong>
                  {grade.date && <time className="grade-row-date quiet-text" dateTime={grade.date}>
                    {formatDate(grade.date)}
                    {grade.assessment?.startTime && ` · ${formatTime(minutesFromTime(grade.assessment.startTime))} · ${grade.assessment.timeZone}`}
                  </time>}
                  {grade.assessment && <small className="quiet-text">{assessmentLabels[grade.assessment.kind]}</small>}
                  {grade.link && <LinkedItem link={grade.link} />}
                </div>
                <dl className="grade-row-values">
                  <div><dt>Résultat</dt><dd>{grade.score === null ? "En attente" : <><GradePercent units={grade.score} />{grade.points && <small className="grade-original-score">{formatScorePoints(grade.points)}</small>}</>}</dd></div>
                  <div><dt>Pondération</dt><dd><GradePercent units={grade.weight} /></dd></div>
                  <div><dt>Note pondérée</dt><dd>{grade.score === null ? "—" : <WeightedPoints earned={grade.score * grade.weight} weight={grade.weight} />}</dd></div>
                </dl>
                <div className="grades-actions grade-row-actions">
                  <button type="button" className="button" disabled={Boolean(editor)}
                    aria-label={`Modifier l’évaluation ${grade.name}`} onClick={() => setEditor(grade)}>
                    <Pencil size={15} aria-hidden="true" /><span>Modifier</span>
                  </button>
                  <button type="button" className="button grade-icon-button grade-delete" disabled={Boolean(editor)}
                    title="Supprimer l’évaluation"
                    aria-label={`Supprimer l’évaluation ${grade.name}`}
                    onClick={() => setRemoval({ kind: "grade", id: grade.id, name: grade.name })}>
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      {removal && <RemovalDialog removal={removal} onClose={() => setRemoval(null)}
        onConfirm={async () => {
          if (removal.kind === "course") {
            await gradesRegistry.removeCourse(course.id);
            await Promise.all([
              cache.invalidateQueries({ queryKey: coursesKey }),
              cache.invalidateQueries({ queryKey: ["sessions"] }),
              cache.invalidateQueries({ queryKey: ["calendar"] }),
              cache.invalidateQueries({ queryKey: ["calendar-course-selection"] }),
              cache.invalidateQueries({ queryKey: ["session-report"] }),
              cache.invalidateQueries({ queryKey: ["search"] }),
            ]);
            navigate("/notes", { replace: true });
          } else {
            await gradesRegistry.removeGrade(course.id, removal.id);
            await refreshCourse();
          }
          setRemoval(null);
        }} />}
    </>
  );
}

function CourseSummary({ course, letter }: { course: Summary; letter?: string }) {
  const { assignedWeight, scoredWeight, earned, scoredCount } = course.progress;
  const thresholdReached = course.passThreshold !== null && earned >= course.passThreshold * fullPercent;
  const state = course.passThreshold === null ? "unset" :
    scoredWeight < fullPercent ? "provisional" : thresholdReached ? "passed" : "failed";
  const result = {
    unset: "Aucun seuil défini", provisional: "Résultat provisoire",
    passed: "Cours réussi", failed: "Seuil non atteint",
  }[state];

  return (
    <section className="course-overview" aria-labelledby="course-overview-title" aria-live="polite">
      <header>
        <h2 id="course-overview-title">Résultat du cours</h2>
        <span className="course-result" data-state={state}>{letter && `${letter} · `}{result}</span>
      </header>
      <CourseProgress progress={course.progress} showLegend />
      <dl className="course-summary">
        <div><dt>Total pondéré</dt><dd>{scoredCount > 0 ? <WeightedPoints earned={earned} /> : "—"}</dd></div>
        <div><dt>Pondération attribuée</dt><dd><GradePercent units={assignedWeight} /></dd></div>
        <div><dt>Pondération notée</dt><dd><GradePercent units={scoredWeight} /></dd></div>
        <div><dt>Seuil de passage</dt><dd>{course.passThreshold === null ? "—" : <GradePercent units={course.passThreshold} />}</dd></div>
      </dl>
    </section>
  );
}

function LinkedItem({ link }: { link: GradeLink }) {
  const parent = `/projets/${link.projectId}`;
  const path = link.kind === "project" ? parent : `${parent}/${link.kind === "task" ? "taches" : "jalons"}/${link.id}`;
  const kind = link.kind === "project" ? "Projet" : link.kind === "task" ? "Tâche" : "Jalon";
  return <Link className="grade-item-link" to={path}>{kind} · {link.title}</Link>;
}

function RemovalDialog({ removal, onClose, onConfirm }: {
  removal: Removal; onClose: () => void; onConfirm: () => Promise<void>;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const isCourse = removal.kind === "course";

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    cancel.current?.focus();
    return () => element?.close();
  }, []);

  return (
    <dialog className="grade-dialog" ref={dialog} aria-labelledby={titleId} aria-describedby={descriptionId}
      onCancel={(event) => { event.preventDefault(); if (!pending) onClose(); }}>
      <h2 id={titleId}>{isCourse ? "Supprimer le cours ?" : "Supprimer l’évaluation ?"}</h2>
      <p id={descriptionId}>{isCourse ? `Le cours « ${removal.name} », ses évaluations et ses séances seront supprimés.` :
        `L’évaluation « ${removal.name} » sera supprimée.`}</p>
      {error && <p role="alert" className="error-text">{error}</p>}
      <div className="form-actions">
        <button ref={cancel} className="button" type="button" onClick={onClose} disabled={pending}>Annuler</button>
        <button className="button grade-delete" type="button" disabled={pending} onClick={async () => {
          setPending(true);
          setError("");
          try { await onConfirm(); }
          catch (error) {
            setError(errorMessage(error));
            setPending(false);
          }
        }}>{pending ? "Suppression…" : "Supprimer"}</button>
      </div>
    </dialog>
  );
}
