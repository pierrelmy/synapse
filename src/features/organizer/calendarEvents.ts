import type { CalendarAssessment, CalendarEvent, CalendarMeeting } from "../../api/organizer";
import { clockInZone } from "../appearance/dateTime";
import { dateFromKey, dateKey, shiftDays } from "./calendarDates";

type Slot = { startMinute: number; endMinute: number };
export type TimedEvent = (CalendarMeeting | CalendarAssessment) & Slot;
export type DisplayEvent = Exclude<CalendarEvent, CalendarMeeting> | TimedEvent;

export function isTimed(event: DisplayEvent): event is TimedEvent {
  return "startMinute" in event;
}

export function groupCalendarEvents(
  events: CalendarEvent[], timeZone: string, range: { start: string; end: string },
) {
  const byDay = new Map<string, DisplayEvent[]>();
  const local = clockInZone(timeZone);
  function add(event: DisplayEvent) {
    if (event.due < range.start || event.due > range.end) return;
    const items = byDay.get(event.due);
    if (items) items.push(event);
    else byDay.set(event.due, [event]);
  }

  for (const event of events) {
    if (event.kind === "assessment" && event.start) {
      const { date, minute } = local(new Date(event.start));
      // Reserve visual space for a point event in the grid without assigning it a duration.
      add({ ...event, due: date, startMinute: minute, endMinute: Math.min(1440, minute + 30) });
      continue;
    }
    if (event.kind !== "meeting") {
      add(event);
      continue;
    }
    const start = local(new Date(event.start));
    const end = local(new Date(event.end));
    for (let day = start.date; day <= end.date; day = dateKey(shiftDays(dateFromKey(day), 1))) {
      const startMinute = day === start.date ? start.minute : 0;
      const endMinute = day === end.date ? end.minute : 1440;
      if (day !== start.date && endMinute === 0) break;
      // A change back to standard time can end a meeting earlier on the wall clock.
      const duration = Math.ceil((Date.parse(event.end) - Date.parse(event.start)) / 60_000);
      const visibleEnd = endMinute > startMinute ? endMinute : Math.min(1440, startMinute + duration);
      add({ ...event, due: day, startMinute, endMinute: visibleEnd });
    }
  }
  for (const items of byDay.values()) {
    items.sort((a, b) => (isTimed(a) ? a.startMinute : -1) - (isTimed(b) ? b.startMinute : -1) ||
      a.title.localeCompare(b.title, "fr-CA"));
  }
  return byDay;
}
