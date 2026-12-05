export const weekdays = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];
export const shortDay = new Intl.DateTimeFormat("fr-CA", { day: "numeric", month: "short", timeZone: "UTC" });
export const fullDay = new Intl.DateTimeFormat("fr-CA", { dateStyle: "full", timeZone: "UTC" });
export const dateKey = (date: Date) => date.toISOString().slice(0, 10);
export const dateFromKey = (key: string) => new Date(`${key}T00:00:00Z`);

export function todayKey() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function shiftDays(date: Date, days: number) {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

export function monthStart(date: Date, shift = 0) {
  const next = new Date(date);
  next.setUTCMonth(next.getUTCMonth() + shift, 1);
  return next;
}

export function weekdayIndex(date: Date) {
  return (date.getUTCDay() + 6) % 7;
}
