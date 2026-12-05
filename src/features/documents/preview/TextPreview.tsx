import { useCallback, useState } from "react";
import { LoadingPreview } from "./AttachmentPreview";
import { decodeText, readAttachment, type PreviewProps } from "./source";
import { usePreview } from "./usePreview";

const linesPerPage = 500;
const itemsPerPage = 100;

function Tree({ label, value, depth }: { label: string; value: unknown; depth: number }) {
  const [open, setOpen] = useState(depth === 0);
  const [shown, setShown] = useState(itemsPerPage);
  if (value === null || typeof value !== "object") {
    return <div className="preview-tree-value"><strong>{label}</strong> {JSON.stringify(value)}</div>;
  }
  if (depth >= 32) return <div className="preview-tree-value">{label} · Profondeur maximale de l’aperçu</div>;
  const keys = open ? Object.keys(value) : [];
  const list = value as Record<string, unknown>;
  return (
    <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{label} {Array.isArray(value) ? `[${value.length}]` : "{…}"}</summary>
      {open && (
        <div className="preview-tree-children">
          {keys.slice(0, shown).map((key) => <Tree key={key} label={key} value={list[key]} depth={depth + 1} />)}
          {keys.length > shown && <button className="button" type="button" onClick={() => setShown(shown + itemsPerPage)}>Afficher la suite</button>}
        </div>
      )}
    </details>
  );
}

type Token = { content: string; color?: string };

async function highlightSql(source: string) {
  const [{ createHighlighterCore }, { createJavaScriptRegexEngine }] = await Promise.all([
    import("shiki/core"), import("shiki/engine/javascript"),
  ]);
  const highlighter = await createHighlighterCore({
    langs: [import("@shikijs/langs/sql")],
    themes: [import("@shikijs/themes/github-light")],
    engine: createJavaScriptRegexEngine(),
  });
  try {
    return highlighter.codeToTokens(source, { lang: "sql", theme: "github-light" }).tokens;
  } finally {
    highlighter.dispose();
  }
}

export default function TextPreview({ source, extension, fail }: PreviewProps) {
  const [page, setPage] = useState(0);
  const [raw, setRaw] = useState(false);
  const structured = ["json", "yaml", "yml"].includes(extension);
  const load = useCallback(async (signal: AbortSignal) => {
    const text = decodeText(await readAttachment(source, signal, structured ? 8 : 24));
    let value: unknown;
    let invalid = false;
    if (structured) {
      try {
        if (extension === "json") value = JSON.parse(text);
        else {
          const { parseAllDocuments } = await import("yaml");
          const entries = parseAllDocuments(text);
          if (entries.some((entry) => entry.errors.length > 0)) throw new Error();
          const converted = entries.map((entry) => entry.toJS({ maxAliasCount: 32 }));
          value = converted.length === 1 ? converted[0] : converted;
        }
      } catch {
        invalid = true;
      }
    }
    let tokens: Token[][] | undefined;
    if (extension === "sql" && text.length < 300_000) {
      try { tokens = await highlightSql(text); } catch { /* Plain text still renders. */ }
    }
    return { lines: text.split(/\r\n?|\n/), tokens, value, invalid };
  }, [source, extension, structured]);
  const result = usePreview(load, fail);
  if (!result) return <LoadingPreview />;
  const start = page * linesPerPage;
  const pages = Math.ceil(result.lines.length / linesPerPage);
  const showTree = structured && !raw && !result.invalid;
  return (
    <>
      {structured && !result.invalid && <div className="preview-toolbar">
        <button className="button" type="button" aria-pressed={raw} onClick={() => setRaw(!raw)}>Texte source</button>
      </div>}
      {result.invalid && <p className="preview-status quiet-text">Structure illisible. Le texte source est affiché.</p>}
      {showTree ? (
        <div className="preview-tree"><Tree label="Racine" value={result.value} depth={0} /></div>
      ) : (
        <>
          {pages > 1 && <div className="preview-toolbar">
            <button className="button" type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>Précédent</button>
            <span>Lignes {start + 1}–{Math.min(start + linesPerPage, result.lines.length)} sur {result.lines.length}</span>
            <button className="button" type="button" disabled={page + 1 === pages} onClick={() => setPage(page + 1)}>Suivant</button>
          </div>}
          <pre className={`preview-code${result.tokens ? " preview-code-highlighted" : ""}`} tabIndex={0}><code>
            {result.tokens ? result.tokens.slice(start, start + linesPerPage).map((line, index) => (
              <span key={index}>{line.map((token, item) => <span key={item} style={{ color: token.color }}>{token.content}</span>)}{"\n"}</span>
            )) : result.lines.slice(start, start + linesPerPage).join("\n")}
          </code></pre>
        </>
      )}
    </>
  );
}
