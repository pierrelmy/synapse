import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Monitor, Moon, Sun } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { dateFormats, defaultDateTime, errorMessage, isPreferences, registry, type DateTimePreferences, type Preferences } from "../../api/registry";
import { PageHeading } from "../../ui/PageHeading";
import { systemTimeZone } from "./dateTime";

const themes = [
  { value: "system", label: "Système", icon: Monitor },
  { value: "light", label: "Clair", icon: Sun },
  { value: "dark", label: "Sombre", icon: Moon },
] as const;

const accents = [
  { value: "iris", label: "Iris" },
  { value: "blue", label: "Bleu" },
  { value: "jade", label: "Jade" },
  { value: "copper", label: "Cuivre" },
] as const;

const preferenceKey = "nexus.appearance";
const appearanceKey = ["appearance-preferences"];
const defaults: Preferences = { theme: "system", accent: "iris" };

function readLegacyPreferences(): Preferences | null {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(preferenceKey) ?? "null");
    return isPreferences(saved) ? saved : null;
  } catch {
    return null;
  }
}

function clearLegacyPreferences() {
  try {
    localStorage.removeItem(preferenceKey);
  } catch {
    // SQLite remains authoritative if the WebView cannot clear legacy storage.
  }
}

export function useAppearance() {
  const cache = useQueryClient();
  const [initialPreferences] = useState(() => readLegacyPreferences() ?? defaults);
  const initialized = useRef(false);
  const saved = useQuery({
    queryKey: appearanceKey,
    networkMode: "always",
    retry: false,
    staleTime: Infinity,
    queryFn: async () => {
      const stored = await registry.preferences();
      if (initialized.current) return stored ?? defaults;

      const legacy = stored === null ? readLegacyPreferences() : null;
      const preferences = legacy ? await registry.savePreferences(legacy) : stored ?? defaults;
      initialized.current = true;
      clearLegacyPreferences();
      return preferences;
    },
  });
  const update = useMutation({
    mutationFn: registry.savePreferences,
    networkMode: "always",
    onSuccess: () => cache.invalidateQueries({ queryKey: appearanceKey }),
  });
  const preferences = saved.data ?? initialPreferences;
  const pending = saved.isFetching || update.isPending;
  const failure = saved.error ?? update.error;

  useEffect(() => {
    document.documentElement.dataset.theme = preferences.theme;
    document.documentElement.dataset.accent = preferences.accent;
  }, [preferences]);

  function save(next: Preferences) {
    if (!pending) update.mutate(next);
  }

  return {
    ...preferences,
    dateTime: preferences.dateTime ?? defaultDateTime,
    pending,
    error: failure ? errorMessage(failure) : "",
    setTheme: (theme: Preferences["theme"]) => save({ ...preferences, theme }),
    setAccent: (accent: Preferences["accent"]) => save({ ...preferences, accent }),
    setDateTime: (dateTime: DateTimePreferences) => save({ ...preferences, dateTime }),
  };
}

function availableZones(selected: string | null, automatic: string) {
  const intl = Intl as typeof Intl & { supportedValuesOf?: (key: "timeZone") => string[] };
  const zones = intl.supportedValuesOf?.("timeZone") ?? [
    "America/Los_Angeles", "America/Denver", "America/Chicago", "America/New_York", "America/Toronto",
    "America/Halifax", "America/St_Johns", "America/Vancouver", "America/Sao_Paulo",
    "Europe/Paris", "Europe/London", "Europe/Berlin", "Africa/Johannesburg",
    "Asia/Dubai", "Asia/Kolkata", "Asia/Singapore", "Asia/Tokyo", "Australia/Sydney", "Pacific/Auckland",
  ];
  return [...new Set(["UTC", automatic, ...(selected ? [selected] : []), ...zones])].sort();
}

export function Appearance({ theme, accent, dateTime, pending, error, setTheme, setAccent, setDateTime }: ReturnType<typeof useAppearance>) {
  const automatic = systemTimeZone();
  return (
    <>
      <PageHeading title="Apparence" description="Personnalise l’affichage de Synapse." />
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="settings" aria-busy={pending}>
        <fieldset className="settings-section" disabled={pending}>
          <legend>Thème</legend>
          <div className="theme-options">
            {themes.map(({ value, label, icon: Icon }) => (
              <label className="theme-option" key={value}>
                <input type="radio" name="theme" checked={theme === value} onChange={() => setTheme(value)} />
                <span className="theme-preview" data-preview={value} aria-hidden="true">
                  <span />
                  <Icon size={20} />
                </span>
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="settings-section" disabled={pending}>
          <legend>Couleur d’accent</legend>
          <div className="accent-options">
            {accents.map(({ value, label }) => (
              <label className="accent-option" key={value}>
                <input type="radio" name="accent" checked={accent === value} onChange={() => setAccent(value)} />
                <span className="accent-swatch" data-accent={value}><Check size={17} aria-hidden="true" /></span>
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="settings-section" disabled={pending}>
          <legend>Date et heure</legend>
          <div className="date-time-options">
            <label className="project-field">Format des heures
              <select value={dateTime.hourFormat} onChange={(event) =>
                setDateTime({ ...dateTime, hourFormat: event.target.value === "12h" ? "12h" : "24h" })}>
                <option value="24h">24 heures (14:30)</option>
                <option value="12h">12 heures (2:30 PM)</option>
              </select>
            </label>
            <label className="project-field">Format des dates
              <select value={dateTime.dateFormat} onChange={(event) =>
                setDateTime({ ...dateTime, dateFormat: event.target.value as DateTimePreferences["dateFormat"] })}>
                {Object.entries(dateFormats).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
            <label className="project-field">Fuseau horaire
              <select value={dateTime.timeZone ?? ""} onChange={(event) =>
                setDateTime({ ...dateTime, timeZone: event.target.value || null })}>
                <option value="">Automatique · {automatic}</option>
                {availableZones(dateTime.timeZone, automatic).map((zone) => <option key={zone} value={zone}>{zone}</option>)}
              </select>
            </label>
          </div>
          <p className="quiet-text date-time-help">Le mode automatique utilise le fuseau horaire de l’appareil.</p>
        </fieldset>
      </div>
    </>
  );
}
