import { Link } from "react-router-dom";
import { assessmentLabels } from "../../api/grades";
import { meetingFormats } from "../../api/meetings";
import { useDateTime } from "../appearance/dateTime";
import { isTimed, type DisplayEvent, type TimedEvent } from "./calendarEvents";
import { deadlinePath } from "../../api/workspace";
import { dateKey, shiftDays, shortDay, weekdayIndex, weekdays } from "./calendarDates";

type PeriodProps = {
  start: Date;
  today: string;
  events: Map<string, DisplayEvent[]>;
  openDay: (day: string) => void;
  disabled: boolean;
};

const eventKey = (event: DisplayEvent) => `${event.kind}-${event.id}`;
function eventPath(event: DisplayEvent) {
  if (event.kind === "meeting") {
    return `/notes/${event.courseId}?${new URLSearchParams({ seance: event.meetingId, date: event.originalDate })}`;
  }
  if (event.kind === "assessment") {
    return `/notes/${event.courseId}?${new URLSearchParams({ evaluation: event.id })}`;
  }
  return deadlinePath(event);
}

function timeSlot(event: TimedEvent, formatTime: (value: number) => string) {
  const start = formatTime(event.startMinute);
  return event.kind === "meeting" ? `${start}–${formatTime(event.endMinute)}` : start;
}

function eventDescription(event: DisplayEvent, timeZone: string) {
  if (event.kind === "meeting") return `${meetingFormats[event.format]} · ${timeZone}`;
  if (event.kind === "assessment") {
    const weight = (event.weight / 100).toLocaleString("fr-CA");
    return `${event.course} · ${assessmentLabels[event.assessmentKind]} · ${weight} %${event.scored ? "" : " · Résultat en attente"}`;
  }
  return `${event.project} · ${event.kind === "task" ? "Tâche" : "Jalon"}`;
}

export function CalendarMonth({ start, end, today, selected, events, openDay, disabled }: PeriodProps & {
  end: Date; selected: string;
}) {
  const { formatDate, formatTime } = useDateTime();
  const offset = weekdayIndex(start);
  const length = Math.ceil((offset + end.getUTCDate()) / 7) * 7;
  return <div className="calendar-grid">
    {weekdays.map((label) => <span className="quiet-text" key={label}>{label.slice(0, 3)}.</span>)}
    {Array.from({ length }, (_, index) => {
      const day = shiftDays(start, index - offset);
      const key = dateKey(day);
      if (day < start || day > end) return <span key={key} className="calendar-blank" />;
      const items = events.get(key) ?? [];
      return <button className="calendar-day" type="button" key={key} data-selected={key === selected} disabled={disabled}
        aria-current={key === today ? "date" : undefined}
        aria-label={`Ouvrir le ${formatDate(key, "full")}, ${items.length} ${items.length === 1 ? "événement" : "événements"}`}
        onClick={() => openDay(key)}>
        <span className="calendar-day-number">{day.getUTCDate()}{items.length > 0 && <small>{items.length}</small>}</span>
        <span className="calendar-day-events" aria-hidden="true">
          {items.slice(0, 2).map((event) => <span key={eventKey(event)} data-meeting={event.kind === "meeting"} data-assessment={event.kind === "assessment"}>
            {isTimed(event) && `${formatTime(event.startMinute)} `}{event.title}
          </span>)}
        </span>
      </button>;
    })}
  </div>;
}

export function Agenda({ date, events }: { date: string; events: DisplayEvent[] }) {
  const { formatTime, formatDate, timeZone } = useDateTime();
  return <div className="calendar-agenda">
    <h3>{formatDate(date, "full")}</h3>
    {events.length ? <ul className="hub-list">
      {events.map((event) => <li className="hub-row calendar-agenda-row" key={eventKey(event)}>
        <span className="calendar-agenda-time">{isTimed(event) ? timeSlot(event, formatTime) : "Toute la journée"}</span>
        <Link className="hub-row-name" to={eventPath(event)}><strong>{event.title}</strong>
          <small>{eventDescription(event, timeZone)}</small>
        </Link>
      </li>)}
    </ul> : <p className="quiet-text">Aucune séance ni échéance à cette date.</p>}
  </div>;
}

function timedItems(events: DisplayEvent[]) {
  return events.filter(isTimed).map((event) => ({ event, start: event.startMinute, end: event.endMinute }));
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

export function CalendarTimeline({ start, today, events, openDay, dayCount, nowMinute, disabled }: PeriodProps & {
  dayCount: 1 | 7; nowMinute: number;
}) {
  const { formatTime, formatDate, dateFormat, timeZone } = useDateTime();
  const days = Array.from({ length: dayCount }, (_, index) => {
    const date = shiftDays(start, index);
    const key = dateKey(date);
    const items = events.get(key) ?? [];
    return { date, key, deadlines: items.filter((item) => !isTimed(item)), meetings: timedItems(items) };
  });
  const bounds = days.flatMap((day) => day.meetings);
  const showsToday = days.some((day) => day.key === today);
  const hourNow = Math.floor(nowMinute / 60);
  const firstHour = bounds.reduce((hour, item) => Math.min(hour, Math.floor(item.start / 60)),
    showsToday ? Math.min(8, hourNow) : 8);
  const lastHour = bounds.reduce((hour, item) => Math.max(hour, Math.ceil(item.end / 60)),
    showsToday ? Math.max(18, hourNow + 1) : 18);
  const span = lastHour - firstHour;
  const top = (minute: number) => `${((minute / 60 - firstHour) / span) * 100}%`;

  return <div className="calendar-week-scroll" role="region"
    aria-label={dayCount === 7 ? "Grille horaire de la semaine" : "Grille horaire du jour"} tabIndex={0}>
    <div className={dayCount === 1 ? "calendar-week calendar-single-day" : "calendar-week"}>
      <div className="calendar-week-header">
        {dayCount === 7 && <span />}
        {dayCount === 7 && days.map(({ date, key }, index) => <button className="calendar-week-day" type="button" key={key}
          aria-current={key === today ? "date" : undefined} disabled={disabled} onClick={() => openDay(key)}>
          <strong>{weekdays[index].slice(0, 3)}.</strong> {dateFormat === "local" ? shortDay.format(date) : formatDate(key)}
        </button>)}
        {days.some((day) => day.deadlines.length) && <>
          <small className="calendar-week-all-day">Toute la journée</small>
          {days.map((day) => <div className="calendar-week-deadlines" key={day.key}>
            {day.deadlines.map((event) => <Link key={eventKey(event)} data-assessment={event.kind === "assessment"}
              title={`${event.title} · ${eventDescription(event, timeZone)}`} to={eventPath(event)}>
              {event.title}{dayCount === 1 && <small className="quiet-text"> · {eventDescription(event, timeZone)}</small>}
            </Link>)}
          </div>)}
        </>}
      </div>
      <div className="calendar-week-grid" style={{ height: span * 54 }}>
        <div className="calendar-week-hours" aria-hidden="true">
          {Array.from({ length: span }, (_, index) => <span key={index} style={{ top: top((firstHour + index) * 60) }}>
            {formatTime((firstHour + index) * 60)}
          </span>)}
        </div>
        {days.map((day) => <div className="calendar-week-column" key={day.key} data-today={day.key === today}>
          {layoutMeetings(day.meetings).map(({ event, start, end, lane, lanes }) => {
            const description = `${timeSlot(event, formatTime)} · ${event.title} · ${eventDescription(event, timeZone)}`;
            return <Link key={eventKey(event)} className="calendar-week-meeting" data-assessment={event.kind === "assessment"} to={eventPath(event)}
              aria-label={`${formatDate(day.key, "full")} · ${description}`} title={description}
              style={{ top: top(start), height: `${(end - start) / (span * 60) * 100}%`,
                left: `${lane / lanes * 100}%`, width: `${100 / lanes}%` }}>
              {event.kind === "meeting" ? <>
                <small>{timeSlot(event, formatTime)}</small><strong>{event.title}</strong>
                <small>{meetingFormats[event.format]}</small>
              </> : <strong>{timeSlot(event, formatTime)} {event.title}</strong>}
            </Link>;
          })}
          {day.key === today && <div className="calendar-now" style={{ top: top(nowMinute) }}
            role="img" aria-label={`Heure actuelle · ${formatTime(nowMinute)} · ${timeZone}`}>
            <span aria-hidden="true">{formatTime(nowMinute)}</span>
          </div>}
        </div>)}
      </div>
    </div>
  </div>;
}
