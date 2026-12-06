import { isAssessmentKind, type AssessmentKind } from "./grades";
import { isMeetingFormat, type MeetingFormat } from "./meetings";
import { action, call, isRecord } from "./registry";

export type CaptureKind = "task" | "idea";
export type Capture = { id: string; kind: CaptureKind; title: string; due: string | null };
export type TrashKind = "project" | "task" | "document";
export type HistoryKind = "project" | "document";
export type TrashItem = { id: string; kind: TrashKind; title: string; deletedAt: string };
export type Dependency = { taskId: string; prerequisiteId: string };
export type Letter = { label: string; threshold: number };
export type Version = { id: number; recordedAt: string; snapshot: Record<string, unknown> };
type CalendarDeadline = { id: string; kind: "task" | "milestone"; projectId: string; project: string; title: string; due: string; sessionId: string | null };
export type CalendarMeeting = {
  id: string; kind: "meeting"; courseId: string; title: string; due: string;
  start: string; end: string; timeZone: string; format: MeetingFormat; meetingId: string; originalDate: string;
};
export type CalendarAssessment = {
  id: string; kind: "assessment"; courseId: string; course: string; title: string; due: string;
  start: string | null; assessmentKind: AssessmentKind; weight: number; scored: boolean;
};
export type CalendarEvent = CalendarDeadline | CalendarMeeting | CalendarAssessment;
export type CourseReport = { id: string; name: string; weighted: number; assessed: number; assigned: number; threshold: number | null; letter: string | null; result: string };

const string = (value: unknown): value is string => typeof value === "string";
const number = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value);
const nullableString = (value: unknown): value is string | null => value === null || string(value);
const nullableNumber = (value: unknown): value is number | null => value === null || number(value);

function list<T>(command: string, item: (value: unknown) => value is T, args?: Record<string, unknown>) {
  return call(command, (value): value is T[] => Array.isArray(value) && value.every(item), args);
}

export const organizer = {
  inbox: () => list("list_inbox", (v): v is Capture => isRecord(v) && string(v.id) && string(v.title) &&
    (v.kind === "task" || v.kind === "idea") && nullableString(v.due)),
  capture: (kind: CaptureKind, title: string, due: string | null) => action("quick_capture", { kind, title, due }),
  fileCapture: (id: string, project: string | null) => call("file_capture", nullableString, { id, project }),
  trash: () => list("list_trash", (v): v is TrashItem => isRecord(v) && string(v.id) && string(v.title) &&
    string(v.deletedAt) && (v.kind === "project" || v.kind === "task" || v.kind === "document")),
  setTrash: (kind: TrashKind, id: string, deleted: boolean) => action("set_item_trash", { kind, id, deleted }),
  dependencies: (project: string) => list("list_dependencies", (v): v is Dependency =>
    isRecord(v) && string(v.taskId) && string(v.prerequisiteId), { project }),
  setDependency: (project: string, task: string, prerequisite: string, enabled: boolean) =>
    action("set_dependency", { project, task, prerequisite, enabled }),
  letters: (course: string) => list("list_course_letters", (v): v is Letter =>
    isRecord(v) && string(v.label) && number(v.threshold), { course }),
  saveLetters: (course: string, letters: Letter[]) => action("save_course_letters", { course, letters }),
  history: (kind: HistoryKind, id: string) => list("list_item_history", (v): v is Version =>
    isRecord(v) && number(v.id) && string(v.recordedAt) && isRecord(v.snapshot), { kind, id }),
  restore: (kind: HistoryKind, id: string, version: number) => action("restore_item_version", { kind, id, version }),
  calendar: (project: string | null, session: string | null, range: { start: string; end: string }) =>
    list("list_calendar", (v): v is CalendarEvent => {
      if (!isRecord(v) || !string(v.id) || !string(v.title) || !string(v.due)) return false;
      if (v.kind === "meeting") {
        return string(v.courseId) && string(v.meetingId) && string(v.originalDate) && string(v.start) && string(v.end) && Date.parse(v.end) > Date.parse(v.start) && string(v.timeZone) && isMeetingFormat(v.format);
      }
      if (v.kind === "assessment") {
        return string(v.courseId) && string(v.course) && (v.start === null || (string(v.start) && Number.isFinite(Date.parse(v.start)))) &&
          isAssessmentKind(v.assessmentKind) && number(v.weight) && typeof v.scored === "boolean";
      }
      return (v.kind === "task" || v.kind === "milestone") && string(v.projectId) && string(v.project) &&
        nullableString(v.sessionId);
    }, { project, session, range }),
  report: (session: string) => list("get_session_report", (v): v is CourseReport =>
    isRecord(v) && string(v.id) && string(v.name) && number(v.weighted) && number(v.assessed) &&
    number(v.assigned) && nullableNumber(v.threshold) && nullableString(v.letter) && string(v.result), { session }),
  export: (format: "ics" | "csv", project: string | null, session: string | null) =>
    call("export_workspace_report", (v): v is boolean => typeof v === "boolean", { format, project, session }),
};
