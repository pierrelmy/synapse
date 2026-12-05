import { action, call, isRecord } from "./registry";

export const statuses = ["todo", "in_progress", "done"] as const;
export type Status = typeof statuses[number];

export const statusLabels: Record<Status, string> = {
  todo: "À faire", in_progress: "En cours", done: "Terminé",
};

type PlanningItem = { id: string; title: string; status: Status };
export type TaskInput = Pick<PlanningItem, "title" | "status"> & {
  parentId: string | null;
  milestoneId: string | null;
  startDate: string | null;
  dueDate: string | null;
};
export type Task = PlanningItem & TaskInput & {
  effectiveDueDate: string | null;
  dueSource: "manual" | "milestone" | null;
};
export type MilestoneInput = Pick<PlanningItem, "title" | "status"> & { dueDate: string };
export type Milestone = PlanningItem & MilestoneInput & { taskCount: number; completedCount: number };
export type Planning = { tasks: Task[]; milestones: Milestone[] };

export function isStatus(value: unknown): value is Status {
  return statuses.some(status => status === value);
}

function nullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isTask(value: unknown): value is Task {
  return isRecord(value) && typeof value.id === "string" && typeof value.title === "string" &&
    isStatus(value.status) && nullableString(value.parentId) && nullableString(value.milestoneId) &&
    nullableString(value.startDate) && nullableString(value.dueDate) && nullableString(value.effectiveDueDate) &&
    (value.dueSource === null || value.dueSource === "manual" || value.dueSource === "milestone");
}

function isMilestone(value: unknown): value is Milestone {
  return isRecord(value) && typeof value.id === "string" && typeof value.title === "string" &&
    isStatus(value.status) && typeof value.dueDate === "string" &&
    typeof value.taskCount === "number" && typeof value.completedCount === "number";
}

function isPlanning(value: unknown): value is Planning {
  return isRecord(value) && Array.isArray(value.tasks) && value.tasks.every(isTask) &&
    Array.isArray(value.milestones) && value.milestones.every(isMilestone);
}

const isId = (value: unknown): value is string => typeof value === "string" && value.length > 0;

export const planning = {
  get: (projectId: string) => call("get_planning", isPlanning, { projectId }),
  saveTask: (projectId: string, id: string | null, input: TaskInput) =>
    call("save_task", isId, { projectId, id, input }),
  saveMilestone: (projectId: string, id: string | null, input: MilestoneInput) =>
    call("save_milestone", isId, { projectId, id, input }),
  assignTask: (projectId: string, id: string, milestoneId: string | null) =>
    action("set_task_milestone", { projectId, id, milestoneId }),
  taskStatus: (projectId: string, id: string, status: Status) =>
    action("set_task_status", { projectId, id, status }),
  milestoneStatus: (projectId: string, id: string, status: Status) =>
    action("set_milestone_status", { projectId, id, status }),
};
