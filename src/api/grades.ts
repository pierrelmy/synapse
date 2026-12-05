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
export type Grade = Omit<GradeInput, "target"> & { id: string; link: GradeLink | null };
export type CourseDetail = { course: CourseSummary; grades: Grade[] };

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

function isGrade(value: unknown): value is Grade {
  return isRecord(value) && typeof value.id === "string" && typeof value.name === "string" &&
    (value.date === null || (typeof value.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.date))) &&
    (value.score === null || isPercent(value.score)) && isPercent(value.weight) &&
    (value.link === null || isLink(value.link)) &&
    (value.points === null || (isRecord(value.points) && isNonnegativeInteger(value.points.earned) &&
      isNonnegativeInteger(value.points.max) && value.points.max > 0 && value.points.earned <= value.points.max));
}

function isDetail(value: unknown): value is CourseDetail {
  return isRecord(value) && isCourseSummary(value.course) &&
    Array.isArray(value.grades) && value.grades.every(isGrade);
}

export const gradesRegistry = {
  list: () => call("list_courses", (value): value is CourseSummary[] =>
    Array.isArray(value) && value.every(isCourseSummary)),
  get: (id: string) => call("get_course", isDetail, { id }),
  saveCourse: (id: string | null, input: CourseInput) => call("save_course", isCourse, { id, input }),
  removeCourse: (id: string) => action("remove_course", { id }),
  saveGrade: (courseId: string, id: string | null, input: GradeInput) =>
    action("save_grade", { courseId, id, input }),
  removeGrade: (courseId: string, id: string) => action("remove_grade", { courseId, id }),
};
