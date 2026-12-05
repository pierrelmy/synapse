import { Archive, CalendarDays, Cloud, Download, FolderKanban, GraduationCap, Settings2, Layers2, Inbox, ListChecks, Trash2 } from "lucide-react";

export const settingsLink = { path: "/reglages", label: "Réglages", icon: Settings2 } as const;
export const updatesLink = { path: "/mise-a-jour", label: "Mise à jour", icon: Download } as const;

export const navigation = [
  { path: "/aujourdhui", label: "Accueil", icon: CalendarDays },
  { path: "/projets", label: "Projets", icon: FolderKanban },
  { path: "/notes", label: "Cours", icon: GraduationCap },
  { path: "/sessions", label: "Sessions", icon: Layers2 },
] as const;

export const commands = [
  ...navigation,
  settingsLink,
  { path: "/aujourdhui/boite", label: "Saisie rapide · Boîte de réception", icon: Inbox },
  { path: "/aujourdhui/a-faire", label: "À faire aujourd’hui", icon: ListChecks },
  { path: "/reglages/corbeille", label: "Corbeille", icon: Trash2 },
  { path: "/reglages/sauvegardes", label: "Sauvegardes", icon: Archive },
  { path: "/reglages/icloud", label: "iCloud", icon: Cloud },
] as const;
