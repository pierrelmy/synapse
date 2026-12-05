import { useQuery } from "@tanstack/react-query";
import { History as HistoryIcon } from "lucide-react";
import { useState } from "react";
import { organizer, type HistoryKind } from "../../api/organizer";
import { errorMessage } from "../../api/registry";
import { useRegistryRefresh } from "./Actions";

const formatDate = new Intl.DateTimeFormat("fr-CA", { dateStyle: "medium", timeStyle: "short" });

export function ItemHistory({ kind, id }: { kind: HistoryKind; id: string }) {
  const [visible, setVisible] = useState(false);
  const [confirmation, setConfirmation] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const refresh = useRegistryRefresh();
  const query = useQuery({
    queryKey: ["history", kind, id], queryFn: () => organizer.history(kind, id),
    enabled: visible, retry: false, networkMode: "always",
  });
  return (
    <details className="item-history" onToggle={(event) => setVisible(event.currentTarget.open)}>
      <summary><HistoryIcon size={15} aria-hidden="true" /> Historique</summary>
      {query.isError && <p role="alert" className="error-text">{errorMessage(query.error)}</p>}
      {query.isLoading && <p role="status">Chargement…</p>}
      {query.data?.length === 0 && <p className="quiet-text">Aucune modification enregistrée.</p>}
      {query.data?.length ? <ul className="hub-list">{query.data.map((version) => (
        <li className="history-row" key={version.id}>
          <strong>{formatDate.format(new Date(version.recordedAt))}</strong>
          <HistoryPreview kind={kind} value={version.snapshot} />
          {confirmation === version.id ? (
            <div className="hub-actions">
              <button type="button" className="button" disabled={busy} onClick={() => setConfirmation(null)}>Annuler</button>
              <button type="button" className="button button-primary" disabled={busy} onClick={async () => {
                setBusy(true); setError("");
                try { await organizer.restore(kind, id, version.id); setConfirmation(null); await refresh(); }
                catch (failure) { setError(errorMessage(failure)); } finally { setBusy(false); }
              }}>Confirmer la restauration</button>
            </div>
          ) : <button type="button" className="button" disabled={busy} onClick={() => setConfirmation(version.id)}>Restaurer cette version</button>}
        </li>
      ))}</ul> : null}
      {error && <p role="alert" className="error-text">{error}</p>}
    </details>
  );
}

function HistoryPreview({ kind, value }: { kind: HistoryKind; value: Record<string, unknown> }) {
  if (kind === "project") return <p className="history-text">{String(value.description || "Description vide")}</p>;
  return <><p><strong>{String(value.title ?? "")}</strong></p>
    <p className="history-text">{String(value.markdown || "Document vide")}</p>
    {Array.isArray(value.tags) && value.tags.length > 0 && <p className="quiet-text">{value.tags.join(" · ")}</p>}</>;
}
