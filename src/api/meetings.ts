import { action, call, isRecord } from "./registry";

export const meetingFormats = {
  in_person: "Présentiel",
  remote: "Distanciel",
  hybrid: "Hybride",
} as const;

export type MeetingFormat = keyof typeof meetingFormats;
export type MeetingInput = {
  startDate: string;
  endDate: string;
  startTime: string;
  endTime: string;
  timeZone: string;
  format: MeetingFormat;
  intervalWeeks: number;
  weekdays: number[];
};
export type MeetingSlot = { date: string; startTime: string; endTime: string };
export type MeetingException = { originalDate: string } & (MeetingSlot | { date?: undefined });
export type Meeting = MeetingInput & { id: string; exceptions: MeetingException[] };
export type ExceptionChange =
  { action: "cancel" | "restore" | "cancel_future" } |
  { action: "move"; slot: MeetingSlot } |
  { action: "move_future"; input: MeetingInput };
export type CalendarView = "month" | "week" | "day";
export type CalendarFilters = { sessionId: string | null; projectId: string | null };
export type CalendarSelection = CalendarFilters & { showAll: boolean; hidden: string[]; view: CalendarView };
type SelectionChange =
  { kind: "mode"; showAll: boolean } |
  { kind: "course"; courseId: string; visible: boolean } |
  { kind: "view"; view: CalendarView } |
  ({ kind: "filters" } & CalendarFilters);

export function isMeetingFormat(value: unknown): value is MeetingFormat {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(meetingFormats, value);
}

function isException(value: unknown): value is MeetingException {
  return isRecord(value) && typeof value.originalDate === "string" &&
    (value.date === undefined ||
      (typeof value.date === "string" && typeof value.startTime === "string" && typeof value.endTime === "string"));
}

function isMeeting(value: unknown): value is Meeting {
  return isRecord(value) && typeof value.id === "string" && typeof value.startDate === "string" &&
    typeof value.endDate === "string" && typeof value.startTime === "string" && typeof value.endTime === "string" &&
    typeof value.timeZone === "string" && isMeetingFormat(value.format) && Number.isInteger(value.intervalWeeks) &&
    Array.isArray(value.exceptions) && value.exceptions.every(isException) &&
    Array.isArray(value.weekdays) && value.weekdays.every((day) => Number.isInteger(day) && day >= 1 && day <= 7);
}

function isSelection(value: unknown): value is CalendarSelection {
  return isRecord(value) && typeof value.showAll === "boolean" &&
    (value.view === "month" || value.view === "week" || value.view === "day") &&
    (value.sessionId === null || typeof value.sessionId === "string") &&
    (value.projectId === null || typeof value.projectId === "string") &&
    Array.isArray(value.hidden) && value.hidden.every((id) => typeof id === "string");
}

export const meetings = {
  list: (course: string) => call("list_course_meetings", (value): value is Meeting[] =>
    Array.isArray(value) && value.every(isMeeting), { course }),
  save: (course: string, id: string | null, input: MeetingInput) =>
    action("save_course_meeting", { course, id, input }),
  remove: (course: string, id: string) => action("remove_course_meeting", { course, id }),
  changeException: (course: string, id: string, date: string, change: ExceptionChange) =>
    action("change_course_meeting_exception", { course, id, date, change }),
  selection: () => call("get_calendar_course_selection", isSelection),
  changeSelection: (change: SelectionChange) => call("change_calendar_course_selection", isSelection, { change }),
};
