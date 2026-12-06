import { action, call, isRecord } from "./registry";

export type Deadline = {
  id: string; kind: "task" | "milestone"; projectId: string; title: string;
  project: string; due: string; inherited: boolean; reminder: number | null; blockedBy: number;
};
export type SearchHit = { path: string; title: string; context: string; kind: string };
export type Session = { id: string; name: string; archived: boolean };
export type Member = { id: string; name: string; sessionId: string | null; kind: "project" | "course" };
type Sessions = { sessions: Session[]; members: Member[] };
export type BackupPreview = {
  token: string;
  metadata: { createdAt: string; appVersion: string } | null;
  projects: number; courses: number; sessions: number; tasks: number; meetings: number;
  grades: number; documents: number; attachments: number;
  missingAttachments: number;
};
type BackupRestoreOutcome = { missingRecoveryAttachments: number };

const string = (value: unknown) => typeof value === "string";
const count = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const isDeadline = (v: unknown): v is Deadline => isRecord(v) && string(v.id) && string(v.projectId) &&
  string(v.title) && string(v.project) && string(v.due) && typeof v.inherited === "boolean" &&
  (v.kind === "task" || v.kind === "milestone") && (v.reminder === null || count(v.reminder)) && count(v.blockedBy);
const isHit = (v: unknown): v is SearchHit => isRecord(v) && typeof v.path === "string" &&
  (v.path.startsWith("/projets/") || v.path.startsWith("/notes/") || v.path.startsWith("/sessions?session=")) &&
  string(v.kind) && string(v.title) && string(v.context);
const isSession = (v: unknown): v is Session => isRecord(v) && string(v.id) && string(v.name) && typeof v.archived === "boolean";
const isMember = (v: unknown): v is Member => isRecord(v) && string(v.id) && string(v.name) &&
  (v.sessionId === null || string(v.sessionId)) && (v.kind === "course" || v.kind === "project");
const isSessions = (v: unknown): v is Sessions => isRecord(v) &&
  Array.isArray(v.sessions) && v.sessions.every(isSession) && Array.isArray(v.members) && v.members.every(isMember);
const isPreview = (v: unknown): v is BackupPreview => isRecord(v) && string(v.token) &&
  (v.metadata === null || (isRecord(v.metadata) && string(v.metadata.appVersion) &&
    typeof v.metadata.createdAt === "string" && Number.isFinite(Date.parse(v.metadata.createdAt)))) &&
  [v.projects, v.courses, v.sessions, v.tasks, v.meetings, v.grades, v.documents, v.attachments, v.missingAttachments].every(count);

export const workspace = {
  deadlines: () => call("workspace_deadlines", (v): v is Deadline[] => Array.isArray(v) && v.every(isDeadline)),
  search: (query: string) => call("search_workspace", (v): v is SearchHit[] => Array.isArray(v) && v.every(isHit), { query }),
  sessions: () => call("list_sessions", isSessions),
  saveSession: (id: string | null, name: string, archived: boolean) =>
    call("save_session", (v): v is string => typeof v === "string", { id, name, archived }),
  assign: (kind: Member["kind"], id: string, session: string | null) => action("assign_session", { kind, id, session }),
  reminder: (kind: Deadline["kind"], id: string, days: number | null) =>
    call("set_reminder", count, { kind, id, days }),
  exportBackup: () => call("export_backup", (v): v is boolean => typeof v === "boolean"),
  inspectBackup: () => call("inspect_backup", (v): v is BackupPreview | null => v === null || isPreview(v)),
  discardBackup: (token: string) => action("discard_backup", { token }),
  restoreBackup: (token: string) => call("restore_backup", (value): value is BackupRestoreOutcome =>
    isRecord(value) && count(value.missingRecoveryAttachments), { token }),
};

export const deadlinePath = (item: Pick<Deadline, "id" | "projectId" | "kind">) =>
  `/projets/${item.projectId}/${item.kind === "task" ? "taches" : "jalons"}/${item.id}`;
export const memberPath = (member: Member) =>
  `${member.kind === "project" ? "/projets" : "/notes"}/${member.id}`;
