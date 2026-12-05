import { action, call, isRecord } from "./registry";

export type DocumentSummary = {
  id: string;
  title: string;
  originalName: string | null;
  tags: string[];
};

export type ProjectDocument = DocumentSummary & { markdown: string | null };

export type DocumentInput = {
  title: string;
  tags: string[];
  markdown: string | null;
};

function isSummary(value: unknown): value is DocumentSummary {
  return isRecord(value) && typeof value.id === "string" && typeof value.title === "string" &&
    (typeof value.originalName === "string" || value.originalName === null) &&
    Array.isArray(value.tags) && value.tags.every((tag: unknown) => typeof tag === "string");
}

function isDocument(value: unknown): value is ProjectDocument {
  return isRecord(value) &&
    (typeof value.markdown === "string" || value.markdown === null) && isSummary(value);
}

export const documents = {
  list: (projectId: string) => call("list_documents", (value): value is DocumentSummary[] =>
    Array.isArray(value) && value.every(isSummary), { projectId }),
  get: (projectId: string, id: string) => call("get_document", isDocument, { projectId, id }),
  create: (projectId: string, input: DocumentInput) => call("create_note", isDocument, { projectId, input }),
  update: (projectId: string, id: string, input: DocumentInput) =>
    call("update_document", isDocument, { projectId, id, input }),
  import: (projectId: string) =>
    call("import_attachment", (value): value is ProjectDocument | null => value === null || isDocument(value), { projectId }),
  importModel: (projectId: string) =>
    call("import_model_bundle", (value): value is ProjectDocument | null => value === null || isDocument(value), { projectId }),
  open: (projectId: string, id: string) => action("open_attachment", { projectId, id }),
  preview: (projectId: string, id: string) => action("preview_attachment", { projectId, id }),
  size: (projectId: string, id: string) => call("attachment_size", (value): value is number =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0, { projectId, id }),
  bytes: async (projectId: string, id: string, offset: number, length: number) => {
    const bytes = await call("read_attachment", (value): value is ArrayBuffer | number[] =>
      (value instanceof ArrayBuffer && value.byteLength === length) ||
      (Array.isArray(value) && value.length === length), { projectId, id, offset, length });
    return new Uint8Array(bytes);
  },
};
