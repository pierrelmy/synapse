import { action, call, isRecord } from "./registry";

export const fullPercent = 10_000;

export type CourseInput = { name: string; passThreshold: number | null };
export type Course = CourseInput & { id: string };
export type CourseProgress = {
  assignedWeight: number;
  scoredWeight: number;
  earned: number;
  scoredCount: number;
  pendingCount: number;
};
export type CourseSummary = Course & { progress: CourseProgress };
export type TargetKind = "project" | "milestone" | "task";
export type Target = { kind: TargetKind; id: string };
export type GradeLink = Target & { projectId: string; title: string };
export type GradePoints = { earned: number; max: number };
export type GradeInput = {
  points: GradePoints | null;
  name: string;
  date: string | null;
  score: number | null;
  weight: number;
  target: Target | null;
};
export const assessmentLabels = { exam: "Examen", submission: "Remise" } as const;
export type AssessmentKind = keyof typeof assessmentLabels;
export type Assessment = {
  kind: AssessmentKind; startTime: string | null; timeZone: string; reminderHours: number | null;
};
export type AssessmentChange = { action: "set"; assessment: Assessment } | { action: "remove" };
export type Grade = Omit<GradeInput, "target"> & { id: string; link: GradeLink | null; assessment?: Assessment | null };
export type CourseDetail = { course: CourseSummary; grades: Grade[] };
export type GradeScenarioInput = {
  name: string;
  assumptions: { target: number | null; letterGoal: string | null; common: number | null; individual: Record<string, number> };
};
export type GradeScenario = GradeScenarioInput & { id: string };

function isPercent(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= fullPercent;
}

function isCourse(value: unknown): value is Course {
  return isRecord(value) && typeof value.id === "string" && typeof value.name === "string" &&
    (value.passThreshold === null || isPercent(value.passThreshold));
}

function isNonnegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isCourseSummary(value: unknown): value is CourseSummary {
  if (!isRecord(value) || !isCourse(value) || !("progress" in value)) return false;
  const progress = value.progress;
  return isRecord(progress) && isPercent(progress.assignedWeight) && isPercent(progress.scoredWeight) &&
    progress.scoredWeight <= progress.assignedWeight && isNonnegativeInteger(progress.earned) &&
    progress.earned <= progress.scoredWeight * fullPercent &&
    isNonnegativeInteger(progress.scoredCount) && isNonnegativeInteger(progress.pendingCount);
}

function isLink(value: unknown): value is GradeLink {
  return isRecord(value) && typeof value.id === "string" && typeof value.projectId === "string" &&
    typeof value.title === "string" &&
    (value.kind === "project" || value.kind === "milestone" || value.kind === "task");
}

export function isAssessmentKind(value: unknown): value is AssessmentKind {
  return value === "exam" || value === "submission";
}

function isAssessment(value: unknown): value is Assessment {
  return isRecord(value) && isAssessmentKind(value.kind) && typeof value.timeZone === "string" &&
    (value.startTime === null || typeof value.startTime === "string") &&
    (value.reminderHours === null || isNonnegativeInteger(value.reminderHours));
}

function isGrade(value: unknown): value is Grade {
  return isRecord(value) && typeof value.id === "string" && typeof value.name === "string" &&
    (value.date === null || (typeof value.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.date))) &&
    (value.score === null || isPercent(value.score)) && isPercent(value.weight) &&
    (value.link === null || isLink(value.link)) &&
    (value.assessment == null || isAssessment(value.assessment)) &&
    (value.points === null || (isRecord(value.points) && isNonnegativeInteger(value.points.earned) &&
      isNonnegativeInteger(value.points.max) && value.points.max > 0 && value.points.earned <= value.points.max));
}

function isDetail(value: unknown): value is CourseDetail {
  return isRecord(value) && isCourseSummary(value.course) &&
    Array.isArray(value.grades) && value.grades.every(isGrade);
}

function isScenario(value: unknown): value is GradeScenario {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.name !== "string" || !isRecord(value.assumptions)) return false;
  const { target, common, letterGoal, individual } = value.assumptions;
  return (target === null || isPercent(target)) && (common === null || isPercent(common)) &&
    (letterGoal === null || typeof letterGoal === "string") && isRecord(individual) && Object.values(individual).every(isPercent);
}

export const gradeScenarios = {
  list: (courseId: string) => call("list_grade_scenarios", (value): value is GradeScenario[] =>
    Array.isArray(value) && value.every(isScenario), { courseId }),
  save: (courseId: string, id: string | null, input: GradeScenarioInput) =>
    call("save_grade_scenario", isScenario, { courseId, id, input }),
  remove: (courseId: string, id: string) => action("remove_grade_scenario", { courseId, id }),
};

export const gradesRegistry = {
  list: () => call("list_courses", (value): value is CourseSummary[] =>
    Array.isArray(value) && value.every(isCourseSummary)),
  get: (id: string) => call("get_course", isDetail, { id }),
  saveCourse: (id: string | null, input: CourseInput) => call("save_course", isCourse, { id, input }),
  removeCourse: (id: string) => action("remove_course", { id }),
  saveGrade: (courseId: string, id: string | null, input: GradeInput, assessment?: AssessmentChange) =>
    action("save_grade", { courseId, id, input, assessment }),
  removeGrade: (courseId: string, id: string) => action("remove_grade", { courseId, id }),
};
