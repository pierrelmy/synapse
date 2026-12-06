import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode } from "react";
import { minutesFromTime, useDateTime } from "../features/appearance/dateTime";
import { dateFromKey, dateKey, monthStart, shiftDays, weekdayIndex, weekdays } from "../features/organizer/calendarDates";

type InputProps = Pick<InputHTMLAttributes<HTMLInputElement>, "id" | "name" | "required" | "aria-describedby"> & {
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
};

type Format = {
  render: (value: string) => string;
  parse: (text: string) => string | null;
  hint: string;
  error: string;
};

function FormattedInput({ value, defaultValue = "", onChange, name, format, picker, ...props }: InputProps & {
  format: Format;
  picker?: (value: string, choose: (value: string) => void) => ReactNode;
}) {
  const [internal, setInternal] = useState(defaultValue);
  const canonical = value ?? internal;
  const [draft, setDraft] = useState<{ text: string; canonical: string; hint: string } | null>(null);
  const activeDraft = draft?.canonical === canonical && draft.hint === format.hint ? draft : null;
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const text = activeDraft?.text.trim();
    ref.current?.setCustomValidity(text && format.parse(text) === null ? format.error : "");
  }, [activeDraft, format]);

  function update(valueToSave: string) {
    if (value === undefined) setInternal(valueToSave);
    onChange?.(valueToSave);
  }

  const input = <input {...props} ref={ref} type="text" inputMode="text"
      autoComplete="off" spellCheck={false} maxLength={24} placeholder={format.hint} title={format.hint}
      value={activeDraft?.text ?? (canonical ? format.render(canonical) : "")}
      onChange={(event) => {
        const text = event.target.value;
        const parsed = text.trim() ? format.parse(text.trim()) : "";
        event.target.setCustomValidity(parsed === null ? format.error : "");
        setDraft({ text, canonical: parsed ?? canonical, hint: format.hint });
        if (parsed !== null) update(parsed);
      }}
      onBlur={() => {
        if (!activeDraft || !activeDraft.text.trim() || format.parse(activeDraft.text.trim()) !== null) {
          ref.current?.setCustomValidity("");
          setDraft(null);
        }
      }}
    />;

  return <>
    {picker ? <div className="formatted-date-input">
      {input}
      {picker(canonical, (next) => {
        setDraft(null);
        ref.current?.setCustomValidity("");
        update(next);
      })}
    </div> : input}
    {name && <input type="hidden" name={name} value={canonical} />}
  </>;
}

const numericDate = (value: string, format: string) => {
  const [year, month, day] = value.split("-");
  if (format === "dmy") return `${day}-${month}-${year}`;
  if (format === "mdy") return `${month}-${day}-${year}`;
  return value;
};

type DateInputProps = InputProps & { min?: string; max?: string };

export function DateField({ label, ...props }: DateInputProps & { label: ReactNode }) {
  const id = useId();
  return <div className="project-field">
    <label htmlFor={id}>{label}</label>
    <DateInput id={id} {...props} />
  </div>;
}

export function DateInput({ min, max, ...props }: DateInputProps) {
  const { dateFormat, formatDate } = useDateTime();
  const hint = dateFormat === "dmy" ? "JJ-MM-AAAA" : dateFormat === "mdy" ? "MM-JJ-AAAA" : "AAAA-MM-JJ";
  const error = `Saisis une date valide au format ${hint}.${min ? ` Date minimale : ${formatDate(min)}.` : ""}${max ? ` Date maximale : ${formatDate(max)}.` : ""}`;
  return <FormattedInput key={dateFormat} {...props} picker={(value, choose) =>
    <DatePicker value={value} min={min} max={max} choose={choose} />} format={{
    hint, error, render: (value) => numericDate(value, dateFormat),
    parse: (text) => {
      const fields = text.split(/[-/.]/);
      if (fields.length !== 3) return null;
      const [year, month, day] = dateFormat === "dmy" ? [fields[2], fields[1], fields[0]] :
        dateFormat === "mdy" ? [fields[2], fields[0], fields[1]] : fields;
      if (!/^\d{4}$/.test(year) || year === "0000" || !/^\d{1,2}$/.test(month) || !/^\d{1,2}$/.test(day)) return null;
      const date = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
      const time = Date.parse(`${date}T00:00:00Z`);
      if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== date ||
        (min && date < min) || (max && date > max)) return null;
      return date;
    },
  }} />;
}

export function TimeInput(props: InputProps) {
  const { hourFormat, formatTime } = useDateTime();
  const twelve = hourFormat === "12h";
  const hint = twelve ? "hh:mm AM/PM" : "HH:mm";
  return <FormattedInput key={hourFormat} {...props} format={{
    hint, error: `Saisis une heure valide au format ${hint}.`,
    render: (value) => formatTime(minutesFromTime(value)),
    parse: (text) => {
      const match = (twelve ? /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i : /^(\d{1,2}):(\d{2})$/).exec(text);
      if (!match) return null;
      const hours = Number(match[1]);
      if (Number(match[2]) > 59 || (twelve ? hours < 1 || hours > 12 : hours > 23)) return null;
      const normalized = twelve ? hours % 12 + (match[3].toUpperCase() === "PM" ? 12 : 0) : hours;
      return `${String(normalized).padStart(2, "0")}:${match[2]}`;
    },
  }} />;
}


const monthLabel = new Intl.DateTimeFormat("fr-CA", { month: "long", year: "numeric", timeZone: "UTC" });

function DatePicker({ value, min = "0001-01-01", max = "9999-12-31", choose }: {
  value: string; min?: string; max?: string; choose: (date: string) => void;
}) {
  const { dateInZone, formatDate } = useDateTime();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [month, setMonth] = useState<Date | null>(null);
  const today = dateInZone(new Date());

  function open() {
    const day = value || today;
    setMonth(monthStart(dateFromKey(day < min ? min : day > max ? max : day)));
  }

  useEffect(() => {
    if (month && !dialog.current?.open) dialog.current?.showModal();
  }, [month]);

  function close() {
    dialog.current?.close();
    setMonth(null);
  }

  return <>
    <button className="button date-picker-trigger" type="button" aria-label="Choisir une date dans le calendrier"
      aria-haspopup="dialog" onClick={open}><CalendarDays size={16} aria-hidden="true" /></button>
    {month && <dialog className="date-picker" ref={dialog} aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); close(); }}>
      <div className="date-picker-header">
        <button className="button" type="button" aria-label="Mois précédent" onClick={() => setMonth(monthStart(month, -1))}
          disabled={dateKey(month) <= dateKey(monthStart(dateFromKey(min)))}>
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <h3 id={titleId}>{monthLabel.format(month)}</h3>
        <button className="button" type="button" aria-label="Mois suivant" onClick={() => setMonth(monthStart(month, 1))}
          disabled={dateKey(month) >= dateKey(monthStart(dateFromKey(max)))}>
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="date-picker-grid">
        {weekdays.map((day) => <span key={day} aria-hidden="true">{day.slice(0, 2)}</span>)}
        {Array.from({ length: weekdayIndex(month) }, (_, index) => <span key={index} />)}
        {Array.from({ length: shiftDays(monthStart(month, 1), -1).getUTCDate() }, (_, index) => {
          const day = dateKey(shiftDays(month, index));
          return <button className="button" type="button" key={day} disabled={day < min || day > max}
            aria-label={formatDate(day, "full")} aria-current={day === today ? "date" : undefined}
            aria-pressed={day === value} onClick={() => { choose(day); close(); }}>{index + 1}</button>;
        })}
      </div>
      <button className="button" type="button" onClick={close}>Fermer</button>
    </dialog>}
  </>;
}
