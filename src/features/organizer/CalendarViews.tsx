import { Link } from "react-router-dom";
import { meetingFormats } from "../../api/meetings";
import type { CalendarEvent, CalendarMeeting } from "../../api/organizer";
import { deadlinePath } from "../../api/workspace";
import { dateKey, fullDay, shiftDays, shortDay, weekdayIndex, weekdays } from "./calendarDates";

type PeriodProps = {
  start: Date;
  today: string;
  events: Map<string, CalendarEvent[]>;
  openDay: (day: string) => void;
};

const eventKey = (event: CalendarEvent) => `${event.kind}-${event.id}`;
const eventPath = (event: CalendarEvent) => event.kind === "meeting" ? `/notes/${event.courseId}` : deadlinePath(event);
const timeSlot = (event: CalendarMeeting) => `${event.startTime}–${event.endTime}`;

export function CalendarMonth({ start, end, today, selected, events, openDay }: PeriodProps & { end: Date; selected: string }) {
  const offset = weekdayIndex(start);
  const length = Math.ceil((offset + end.getUTCDate()) / 7) * 7;
  return <div className="calendar-grid">
    {weekdays.map((label) => <span className="quiet-text" key={label}>{label.slice(0, 3)}.</span>)}
    {Array.from({ length }, (_, index) => {
      const day = shiftDays(start, index - offset);
      const key = dateKey(day);
      if (day < start || day > end) return <span key={key} className="calendar-blank" />;
      const items = events.get(key) ?? [];
      return <button className="calendar-day" type="button" key={key} data-selected={key === selected}
        aria-current={key === today ? "date" : undefined}
        aria-label={`Ouvrir le ${fullDay.format(day)}, ${items.length} ${items.length === 1 ? "événement" : "événements"}`}
        onClick={() => openDay(key)}>
        <span className="calendar-day-number">{day.getUTCDate()}{items.length > 0 && <small>{items.length}</small>}</span>
        <span className="calendar-day-events" aria-hidden="true">
          {items.slice(0, 2).map((event) => <span key={eventKey(event)} data-meeting={event.kind === "meeting"}>
            {event.kind === "meeting" && `${event.startTime} `}{event.title}
          </span>)}
        </span>
      </button>;
    })}
  </div>;
}

export function Agenda({ date, heading, events }: { date: Date; heading: boolean; events: CalendarEvent[] }) {
  return <div className="calendar-agenda">
    {heading && <h3>{fullDay.format(date)}</h3>}
    {events.length ? <ul className="hub-list">
      {events.map((event) => <li className="hub-row calendar-agenda-row" key={eventKey(event)}>
        <span className="calendar-agenda-time">{event.kind === "meeting" ? timeSlot(event) : "Toute la journée"}</span>
        <Link className="hub-row-name" to={eventPath(event)}><strong>{event.title}</strong>
          <small>{event.kind === "meeting" ? `${meetingFormats[event.format]} · ${event.timeZone}` :
            `${event.project} · ${event.kind === "task" ? "Tâche" : "Jalon"}`}</small>
        </Link>
      </li>)}
    </ul> : <p className="quiet-text">Aucune séance ni échéance à cette date.</p>}
  </div>;
}

function minutes(time: string) {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

function timedItems(events: CalendarEvent[]) {
  return events.flatMap((event) => {
    if (event.kind !== "meeting") return [];
    const start = minutes(event.startTime);
    const end = minutes(event.endTime);
    return [{ event, start, end: end > start ? end : 24 * 60 }];
  });
}

function layoutMeetings(items: ReturnType<typeof timedItems>) {
  const placements: (ReturnType<typeof timedItems>[number] & { lane: number; lanes: number })[] = [];
  let groupStart = 0;
  let laneEnds: number[] = [];
  function finishGroup() {
    for (let index = groupStart; index < placements.length; index++) placements[index].lanes = laneEnds.length;
    groupStart = placements.length;
    laneEnds = [];
  }
  for (const item of items) {
    if (laneEnds.every((end) => end <= item.start)) finishGroup();
    const available = laneEnds.findIndex((end) => end <= item.start);
    const lane = available === -1 ? laneEnds.length : available;
    laneEnds[lane] = item.end;
    placements.push({ ...item, lane, lanes: 1 });
  }
  finishGroup();
  return placements;
}

export function CalendarWeek({ start, today, events, openDay }: PeriodProps) {
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = shiftDays(start, index);
    const key = dateKey(date);
    const items = events.get(key) ?? [];
    return { date, key, deadlines: items.filter((item) => item.kind !== "meeting"), meetings: timedItems(items) };
  });
  const bounds = days.flatMap((day) => day.meetings);
  const firstHour = bounds.reduce((hour, item) => Math.min(hour, Math.floor(item.start / 60)), 8);
  const lastHour = bounds.reduce((hour, item) => Math.max(hour, Math.ceil(item.end / 60)), 18);
  const span = lastHour - firstHour;
  const top = (minute: number) => `${((minute / 60 - firstHour) / span) * 100}%`;

  return <div className="calendar-week-scroll" role="region" aria-label="Grille horaire de la semaine" tabIndex={0}>
    <div className="calendar-week">
      <div className="calendar-week-header">
        <span />
        {days.map(({ date, key }, index) => <button className="calendar-week-day" type="button" key={key}
          aria-current={key === today ? "date" : undefined} onClick={() => openDay(key)}>
          <strong>{weekdays[index].slice(0, 3)}.</strong> {shortDay.format(date)}
        </button>)}
        {days.some((day) => day.deadlines.length) && <>
          <small className="calendar-week-all-day">Toute la journée</small>
          {days.map((day) => <div className="calendar-week-deadlines" key={day.key}>
            {day.deadlines.map((event) => <Link key={eventKey(event)} title={event.title} to={eventPath(event)}>{event.title}</Link>)}
          </div>)}
        </>}
      </div>
      <div className="calendar-week-grid" style={{ height: span * 54 }}>
        <div className="calendar-week-hours" aria-hidden="true">
          {Array.from({ length: span }, (_, index) => <span key={index} style={{ top: top((firstHour + index) * 60) }}>
            {String(firstHour + index).padStart(2, "0")}:00
          </span>)}
        </div>
        {days.map((day) => <div className="calendar-week-column" key={day.key} data-today={day.key === today}>
          {layoutMeetings(day.meetings).map(({ event, start, end, lane, lanes }) => {
            const description = `${timeSlot(event)} · ${event.title} · ${meetingFormats[event.format]} · ${event.timeZone}`;
            return <Link key={eventKey(event)} className="calendar-week-meeting" to={eventPath(event)}
              aria-label={`${fullDay.format(day.date)} · ${description}`} title={description}
              style={{ top: top(start), height: `${(end - start) / (span * 60) * 100}%`,
                left: `${lane / lanes * 100}%`, width: `${100 / lanes}%` }}>
              <small>{timeSlot(event)}</small><strong>{event.title}</strong>
              <small>{meetingFormats[event.format]}</small>
            </Link>;
          })}
        </div>)}
      </div>
    </div>
  </div>;
}
