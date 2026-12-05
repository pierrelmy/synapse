import { createContext, useContext } from "react";
import { defaultDateTime } from "../../api/registry";

export const DateTimeContext = createContext(defaultDateTime);

export function systemTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

export function clockInZone(timeZone: string) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  return (instant: Date) => {
    const parts = Object.fromEntries(formatter.formatToParts(instant).map(({ type, value }) => [type, value]));
    return { date: `${parts.year.padStart(4, "0")}-${parts.month}-${parts.day}`, minute: Number(parts.hour) * 60 + Number(parts.minute) };
  };
}

export function minutesFromTime(time: string) {
  const [hour, minute] = time.split(":").map(Number);
  return hour * 60 + minute;
}

const civilFormat = {
  short: new Intl.DateTimeFormat("fr-CA", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }),
  full: new Intl.DateTimeFormat("fr-CA", { dateStyle: "full", timeZone: "UTC" }),
  medium: new Intl.DateTimeFormat("fr-CA", { dateStyle: "medium", timeZone: "UTC" }),
};

export function useDateTime() {
  const settings = useContext(DateTimeContext);
  const timeZone = settings.timeZone ?? systemTimeZone();

  function formatDate(value: string, style: keyof typeof civilFormat = "medium") {
    const [year, month, day] = value.split("-");
    switch (settings.dateFormat) {
      case "ymd": return value;
      case "dmy": return `${day}-${month}-${year}`;
      case "mdy": return `${month}-${day}-${year}`;
      default: return civilFormat[style].format(new Date(`${value}T00:00:00Z`));
    }
  }

  function formatTime(minutes: number) {
    const hour = Math.floor(minutes / 60) % 24;
    const minute = String(minutes % 60).padStart(2, "0");
    if (settings.hourFormat === "12h") return `${hour % 12 || 12}:${minute} ${hour < 12 ? "AM" : "PM"}`;
    return `${String(hour).padStart(2, "0")}:${minute}`;
  }

  function formatInstant(instant: Date) {
    const { date, minute } = clockInZone(timeZone)(instant);
    return `${formatDate(date)} · ${formatTime(minute)}`;
  }

  const dateInZone = (instant: Date) => clockInZone(timeZone)(instant).date;
  return { ...settings, timeZone, dateInZone, formatDate, formatTime, formatInstant };
}
