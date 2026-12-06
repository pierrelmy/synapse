import { Archive, CalendarDays, Cloud, Download, FolderKanban, FolderPlus, GraduationCap, Settings2, Layers2, Inbox, ListChecks, Trash2, type LucideIcon } from "lucide-react";

export type NavigationCommand = { path: string; label: string; icon: LucideIcon; keywords?: string };

export const settingsLink = {
  path: "/reglages", label: "Réglages", icon: Settings2, keywords: "apparence thème préférences formats date et heure fuseau horaire",
} as const;
export const updatesLink = {
  path: "/mise-a-jour", label: "Mise à jour", icon: Download, keywords: "version versions changelog notes de version",
} as const;

export const navigation = [
  { path: "/aujourdhui", label: "Accueil", icon: CalendarDays, keywords: "calendrier agenda horaire" },
  { path: "/projets", label: "Projets", icon: FolderKanban },
  { path: "/notes", label: "Cours", icon: GraduationCap, keywords: "notes barème séances évaluations" },
  { path: "/sessions", label: "Sessions", icon: Layers2 },
] as const;

export const additionalCommands = [
  { path: "/aujourdhui/boite", label: "Saisie rapide · Boîte de réception", icon: Inbox, keywords: "capture idée" },
  { path: "/aujourdhui/a-faire", label: "À faire aujourd’hui", icon: ListChecks },
  { path: "/projets/nouveau", label: "Nouveau projet", icon: FolderPlus },
  { path: "/reglages/corbeille", label: "Corbeille", icon: Trash2 },
  { path: "/reglages/sauvegardes", label: "Sauvegardes", icon: Archive },
  { path: "/reglages/icloud", label: "iCloud", icon: Cloud },
] as const;
