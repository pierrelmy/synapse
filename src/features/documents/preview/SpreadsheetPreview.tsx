import { useEffect, useRef, useState } from "react";
import { errorMessage } from "../../../api/registry";
import { LoadingPreview } from "./AttachmentPreview";
import { PreviewError, readAttachment, type PreviewProps } from "./source";
import type { TableData, TableRequest, TableResponse } from "./table.worker";

const pageSize = 150;

export default function SpreadsheetPreview({ source, extension, fail }: PreviewProps) {
  const worker = useRef<Worker>(null);
  const [data, setData] = useState<TableData>();
  const [sheet, setSheet] = useState(0);
  const [page, setPage] = useState(0);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const parser = new Worker(new URL("./table.worker.ts", import.meta.url), { type: "module" });
    worker.current = parser;
    parser.onmessage = (event: MessageEvent<TableResponse>) => {
      if ("error" in event.data) fail(event.data.error);
      else {
        setData(event.data);
        setPending(false);
      }
    };
    parser.onerror = () => fail("Le tableau ne peut pas être interprété sur cet appareil.");
    void readAttachment(source, controller.signal, 32).then((bytes) => {
      if (!controller.signal.aborted) {
        const request: TableRequest = { bytes: bytes.buffer, extension };
        parser.postMessage(request, [bytes.buffer]);
      }
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) fail(error instanceof PreviewError ? error.message : errorMessage(error));
    });
    return () => {
      controller.abort();
      parser.terminate();
      worker.current = null;
    };
  }, [source, extension, fail]);

  if (!data) return <LoadingPreview />;
  const start = page * pageSize;
  const csv = data.sheets.length === 0;
  const hasRows = data.rows.length > 0;
  const rows = csv ? data.rows.slice(1) : data.rows;
  const columns = Array.from({ length: data.columns }, (_, index) => index);
  const pages = Math.ceil(rows.length / pageSize);

  return (
    <>
      {(data.sheets.length > 1 || pages > 1) && <div className="preview-toolbar">
        {data.sheets.length > 1 && <label>Feuille <select value={sheet} disabled={pending}
          onChange={(event) => {
            const index = Number(event.target.value);
            setSheet(index);
            setPage(0);
            setPending(true);
            worker.current?.postMessage({ sheet: index } satisfies TableRequest);
          }}>
          {data.sheets.map((name, index) => <option key={name} value={index}>{name}</option>)}
        </select></label>}
        {pages > 1 && !pending && <>
          <button className="button" type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>Précédent</button>
          <span>{page + 1} / {pages}</span>
          <button className="button" type="button" disabled={page + 1 === pages} onClick={() => setPage(page + 1)}>Suivant</button>
        </>}
      </div>}
      {pending ? <LoadingPreview /> : !hasRows ? <p className="preview-status quiet-text">Ce tableau est vide.</p> : <>
        {data.truncated && <p className="preview-status quiet-text">Aperçu limité à 10 000 lignes et 200 colonnes.</p>}
        <div className="preview-table-scroll" tabIndex={0} aria-label="Tableau">
          <table className="preview-table">
            <thead><tr><th scope="col">N°</th>{columns.map((column) => (
              <th scope="col" key={column}>{(csv && data.rows[0]?.[column]) || column + 1}</th>
            ))}</tr></thead>
            <tbody>
              {rows.slice(start, start + pageSize).map((row, index) => (
                <tr key={start + index}><th scope="row">{start + index + 1}</th>
                  {columns.map((column) => <td key={column}>{row[column]}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>}
    </>
  );
}
