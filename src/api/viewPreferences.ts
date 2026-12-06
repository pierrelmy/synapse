import { call } from "./registry";

const gradeSorts = [
  "name-asc", "name-desc", "score-asc", "score-desc", "date-asc", "date-desc", "weight-asc", "weight-desc",
] as const;
export type GradeSortOrder = typeof gradeSorts[number];
export const isGradeSortOrder = (value: unknown): value is GradeSortOrder => gradeSorts.some((sort) => sort === value);

export type PlanningMode = "list" | "kanban" | "gantt";
export const isPlanningMode = (value: unknown): value is PlanningMode =>
  value === "list" || value === "kanban" || value === "gantt";

type PlanningScope = { projectId: string; section: "taches" | "jalons" };

export const viewPreferences = {
  gradeSort: (courseId: string) => call("get_grade_sort", isGradeSortOrder, { courseId }),
  setGradeSort: (courseId: string, sort: GradeSortOrder) => call("set_grade_sort", isGradeSortOrder, { courseId, sort }),
  planningView: (scope: PlanningScope) => call("get_planning_view", isPlanningMode, scope),
  setPlanningView: (scope: PlanningScope & { view: PlanningMode }) => call("set_planning_view", isPlanningMode, scope),
};
