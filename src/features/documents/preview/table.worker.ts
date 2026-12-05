import Papa from "papaparse";
import * as XLSX from "xlsx";
import { checkOfficeArchive, readArchive } from "./archive";
import { decodeText, PreviewError } from "./source";

const rowLimit = 10_000;
const columnLimit = 200;

export type TableData = { sheets: string[]; rows: string[][]; columns: number; truncated: boolean };
export type TableRequest = { bytes: ArrayBuffer; extension: string } | { sheet: number };
export type TableResponse = TableData | { error: string };

let workbook: XLSX.WorkBook | undefined;

function delimited(bytes: Uint8Array, extension: string): TableData {
  const parsed = Papa.parse<string[]>(decodeText(bytes), {
    delimiter: extension === "tsv" ? "\t" : "",
    skipEmptyLines: "greedy",
    preview: rowLimit + 1,
  });
  if (parsed.errors.some((error) => error.type === "Quotes")) {
    throw new PreviewError("Le fichier délimité contient un champ entre guillemets incomplet.");
  }
  const width = parsed.data.reduce((max, row) => Math.max(max, row.length), 0);
  return {
    sheets: [], rows: parsed.data.slice(0, rowLimit).map((row) => row.slice(0, columnLimit)),
    columns: Math.min(width, columnLimit), truncated: parsed.meta.truncated || parsed.data.length > rowLimit || width > columnLimit,
  };
}

function sheet(index: number): TableData {
  if (!workbook) throw new Error();
  const sheets = workbook.SheetNames;
  const worksheet = workbook.Sheets[sheets[index]];
  if (!worksheet?.["!ref"]) return { sheets, rows: [], columns: 0, truncated: false };
  const range = XLSX.utils.decode_range(worksheet["!ref"]);
  const full = XLSX.utils.decode_range(worksheet["!fullref"] ?? worksheet["!ref"]);
  range.e.r = Math.min(range.e.r, range.s.r + rowLimit - 1);
  range.e.c = Math.min(range.e.c, range.s.c + columnLimit - 1);
  const rows = XLSX.utils.sheet_to_json<string[]>(worksheet, { header: 1, raw: false, defval: "", range });
  return { sheets, rows, columns: range.e.c - range.s.c + 1, truncated: full.e.r > range.e.r || full.e.c > range.e.c };
}

self.onmessage = (event: MessageEvent<TableRequest>) => {
  try {
    const request = event.data;
    if ("sheet" in request) {
      self.postMessage(sheet(request.sheet));
      return;
    }
    const bytes = new Uint8Array(request.bytes);
    if (["csv", "tsv"].includes(request.extension)) {
      self.postMessage(delimited(bytes, request.extension));
      return;
    }
    if (["xlsx", "ods"].includes(request.extension)) {
      if (request.extension === "xlsx") checkOfficeArchive(bytes);
      else {
        // ODS uses ZIP with its own manifest.
        if (!readArchive(bytes, (name) => name === "mimetype").mimetype) throw new Error();
      }
    }
    workbook = XLSX.read(bytes, { sheetRows: rowLimit + 1, dense: true, cellFormula: false, cellHTML: false });
    self.postMessage(sheet(0));
  } catch (error) {
    self.postMessage({ error: error instanceof PreviewError ? error.message : "Ce tableau est illisible ou protégé." });
  }
};
