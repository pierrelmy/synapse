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
export type Meeting = MeetingInput & { id: string };
export type CourseSelection = { showAll: boolean; hidden: string[] };
type SelectionChange = { kind: "mode"; showAll: boolean } | { kind: "course"; courseId: string; visible: boolean };

export function isMeetingFormat(value: unknown): value is MeetingFormat {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(meetingFormats, value);
}

function isMeeting(value: unknown): value is Meeting {
  return isRecord(value) && typeof value.id === "string" && typeof value.startDate === "string" &&
    typeof value.endDate === "string" && typeof value.startTime === "string" && typeof value.endTime === "string" &&
    typeof value.timeZone === "string" && isMeetingFormat(value.format) && Number.isInteger(value.intervalWeeks) &&
    Array.isArray(value.weekdays) && value.weekdays.every((day) => Number.isInteger(day) && day >= 1 && day <= 7);
}

function isSelection(value: unknown): value is CourseSelection {
  return isRecord(value) && typeof value.showAll === "boolean" &&
    Array.isArray(value.hidden) && value.hidden.every((id) => typeof id === "string");
}

export const meetings = {
  list: (course: string) => call("list_course_meetings", (value): value is Meeting[] =>
    Array.isArray(value) && value.every(isMeeting), { course }),
  save: (course: string, id: string | null, input: MeetingInput) =>
    action("save_course_meeting", { course, id, input }),
  remove: (course: string, id: string) => action("remove_course_meeting", { course, id }),
  selection: () => call("get_calendar_course_selection", isSelection),
  changeSelection: (change: SelectionChange) => call("change_calendar_course_selection", isSelection, { change }),
};
