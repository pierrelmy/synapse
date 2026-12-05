import { invoke } from "@tauri-apps/api/core";

export type ProjectInput = {
  name: string;
  description: string;
  repositoryUrl: string | null;
  accent: Accent | null;
};

export type Project = ProjectInput & { id: string; createdAt: string; updatedAt: string };

export const themes = ["system", "light", "dark"] as const;
export const accents = ["iris", "blue", "jade", "copper"] as const;

export type Accent = typeof accents[number];
export const accentLabels: Record<Accent, string> = { iris: "Iris", blue: "Bleu", jade: "Jade", copper: "Cuivre" };

export function isAccent(value: unknown): value is Accent {
  return accents.some((accent) => accent === value);
}

export const dateFormats = {
  local: "Français (Canada)",
  ymd: "YYYY-MM-DD",
  dmy: "DD-MM-YYYY",
  mdy: "MM-DD-YYYY",
} as const;

export type DateTimePreferences = {
  dateFormat: keyof typeof dateFormats;
  hourFormat: "12h" | "24h";
  timeZone: string | null;
};

export const defaultDateTime: DateTimePreferences = { dateFormat: "local", hourFormat: "24h", timeZone: null };

export type Preferences = {
  theme: typeof themes[number];
  accent: Accent;
  dateTime?: DateTimePreferences;
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object";
}

function isProject(value: unknown): value is Project {
  return isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.description === "string" &&
    (value.repositoryUrl === null || typeof value.repositoryUrl === "string") &&
    (value.accent === null || isAccent(value.accent)) &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string";
}

function isDateTime(value: unknown): value is DateTimePreferences {
  return isRecord(value) && typeof value.dateFormat === "string" &&
    Object.prototype.hasOwnProperty.call(dateFormats, value.dateFormat) &&
    (value.hourFormat === "12h" || value.hourFormat === "24h") &&
    (value.timeZone === null || typeof value.timeZone === "string");
}

export function isPreferences(value: unknown): value is Preferences {
  return isRecord(value) &&
    themes.some((theme) => theme === value.theme) &&
    isAccent(value.accent) && (value.dateTime === undefined || isDateTime(value.dateTime));
}

export class RegistryError extends Error {
  constructor(readonly code: string, message: string, readonly field?: string) {
    super(message);
  }
}

function registryError(error: unknown): RegistryError {
  if (isRecord(error)) {
    if (error.code === "validation" && typeof error.message === "string" &&
        typeof error.field === "string") {
      return new RegistryError("validation", error.message, error.field);
    }
    if (error.code === "not_found") {
      return new RegistryError("not_found", "Le projet ou son lien de dépôt est introuvable.");
    }
    if (error.code === "document_missing") {
      return new RegistryError(error.code, "Ce document est introuvable.");
    }
    const workspaceErrors: Record<string, string> = {
      workspace_missing: "Cet élément est introuvable ou a changé. Actualise la vue.",
      backup_invalid: "Cette archive Synapse est illisible, incomplète ou issue d’une autre version.",
      backup_failed: "Impossible de terminer l’opération de sauvegarde ou de restauration.",
      notifications_denied: "Autorise les notifications pour Synapse dans les réglages système.",
      notifications_unavailable: "Impossible de programmer les notifications sur cet appareil.",
      reminder_past: "L’heure correspondant à ce rappel est déjà passée.",
      cloud_unavailable: "La synchronisation iCloud est indisponible pour le moment.",
      cloud_account_changed: "Le compte iCloud a changé. Reconnecte le compte associé à ces données.",
      cloud_cursor_expired: "Le point de reprise iCloud a expiré. Les échanges sont bloqués.",
    };
    if (typeof error.code === "string" && Object.prototype.hasOwnProperty.call(workspaceErrors, error.code)) {
      return new RegistryError(error.code, workspaceErrors[error.code]);
    }
    if (error.code === "course_missing") {
      return new RegistryError(error.code, "Ce cours est introuvable.");
    }
    if (error.code === "grade_missing") {
      return new RegistryError(error.code, "Cette note est introuvable dans ce cours.");
    }
    if (error.code === "planning_missing") {
      return new RegistryError(error.code, "Cette tâche ou ce jalon est introuvable.");
    }
    if (error.code === "file_missing") {
      return new RegistryError(error.code, "La copie locale est introuvable ou inaccessible.");
    }
    if (error.code === "file_copy") {
      return new RegistryError(error.code, "Impossible de copier ce fichier. Vérifie qu’il est lisible et que sa taille ne dépasse pas 100 Mio.");
    }
    if (error.code === "file_open") {
      return new RegistryError(error.code, "Impossible d’ouvrir ce fichier dans l’application associée.");
    }
    if (error.code === "unsupported_file") {
      return new RegistryError(error.code, "Ce format de fichier ne peut pas être joint.");
    }
    if (error.code === "open_failed") {
      return new RegistryError("open_failed", "Impossible d’ouvrir le dépôt dans le navigateur.");
    }
  }
  return new RegistryError("storage", "Impossible d’accéder aux données locales. Réessaie.");
}

export async function call<T>(
  command: string,
  valid: (value: unknown) => value is T,
  args?: Record<string, unknown>,
): Promise<T> {
  try {
    const result = await invoke<unknown>(command, args);
    if (valid(result)) return result;
    throw new Error("Réponse inattendue du registre");
  } catch (error) {
    throw registryError(error);
  }
}

export async function action(command: string, args: Record<string, unknown>): Promise<void> {
  try {
    await invoke(command, args);
  } catch (error) {
    throw registryError(error);
  }
}

export const registry = {
  list: () => call("list_projects", (value): value is Project[] =>
    Array.isArray(value) && value.every(isProject)),
  get: (id: string) => call("get_project", isProject, { id }),
  create: (input: ProjectInput) => call("create_project", isProject, { input }),
  update: (id: string, input: ProjectInput) => call("update_project", isProject, { id, input }),
  openRepository: (id: string) => action("open_project_repository", { id }),
  preferences: () => call("get_preferences", (value): value is Preferences | null =>
    value === null || isPreferences(value)),
  savePreferences: (preferences: Preferences) => call("update_preferences", isPreferences, { preferences }),
};

export function errorMessage(error: unknown) {
  return error instanceof RegistryError ? error.message : "Une erreur est survenue. Réessaie.";
}
