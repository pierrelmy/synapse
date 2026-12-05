import { Check, Monitor, Moon, Sun } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { errorMessage, isPreferences, registry, type Preferences } from "../../api/registry";
import { PageHeading } from "../../ui/PageHeading";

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
  const [preferences, setPreferences] = useState(() => readLegacyPreferences() ?? defaults);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState("");
  const saving = useRef(false);

  useEffect(() => {
    let active = true;
    async function loadPreferences() {
      try {
        const saved = await registry.preferences();
        if (!active) return;
        const legacy = readLegacyPreferences();
        const next = saved ?? (legacy ? await registry.savePreferences(legacy) : defaults);
        if (active) {
          setPreferences(next);
          clearLegacyPreferences();
        }
      } catch (failure) {
        if (active) setError(errorMessage(failure));
      } finally {
        if (active) setPending(false);
      }
    }
    void loadPreferences();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = preferences.theme;
    document.documentElement.dataset.accent = preferences.accent;
  }, [preferences]);

  async function save(next: Preferences) {
    if (pending || saving.current) return;
    saving.current = true;
    setError("");
    setPending(true);
    try {
      setPreferences(await registry.savePreferences(next));
      clearLegacyPreferences();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  return {
    ...preferences,
    pending,
    error,
    setTheme: (theme: Preferences["theme"]) => void save({ ...preferences, theme }),
    setAccent: (accent: Preferences["accent"]) => void save({ ...preferences, accent }),
  };
}

export function Appearance({ theme, accent, pending, error, setTheme, setAccent }: ReturnType<typeof useAppearance>) {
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
      </div>
    </>
  );
}
