import { useQueryClient } from "@tanstack/react-query";
import { Trash2, Undo2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { organizer, type TrashKind } from "../../api/organizer";
import { errorMessage } from "../../api/registry";
import "./organizer.css";

type Undo = { message: string; run: () => Promise<void> };
export function announceUndo(message: string, run: () => Promise<void>) {
  window.dispatchEvent(new CustomEvent<Undo>("synapse-undo", { detail: { message, run } }));
}

export function UndoNotice() {
  const [entry, setEntry] = useState<Undo | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    function receive(event: Event) {
      setEntry((event as CustomEvent<Undo>).detail);
      setError("");
    }
    window.addEventListener("synapse-undo", receive);
    return () => window.removeEventListener("synapse-undo", receive);
  }, []);
  if (!entry) return null;
  return <div className="undo-notice">
    <span role="status">{entry.message}</span>
    <button className="button" type="button" disabled={busy} onClick={async () => {
      setBusy(true);
      try { await entry.run(); setEntry((current) => current === entry ? null : current); }
      catch (failure) { setError(errorMessage(failure)); }
      finally { setBusy(false); }
    }}><Undo2 size={15} aria-hidden="true" /> Annuler</button>
    <button className="button" type="button" disabled={busy} aria-label="Fermer le message" onClick={() => setEntry(null)}>Fermer</button>
    {error && <p role="alert" className="error-text">{error}</p>}
  </div>;
}

export function useRegistryRefresh() {
  const cache = useQueryClient();
  return async () => {
    window.dispatchEvent(new Event("synapse-data-changed"));
    await cache.invalidateQueries({ predicate: ({ queryKey }) => queryKey[0] !== "cloud-tick" });
  };
}

export function TrashButton({ kind, id, returnTo }: { kind: TrashKind; id: string; returnTo: string }) {
  const navigate = useNavigate();
  const refresh = useRegistryRefresh();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return <span className="trash-action">
    <button className="button" type="button" disabled={busy} onClick={async () => {
      setBusy(true); setError("");
      try {
        await organizer.setTrash(kind, id, true);
        navigate(returnTo, { replace: true });
        announceUndo("Déplacé dans la corbeille.", async () => {
          await organizer.setTrash(kind, id, false);
          await refresh();
        });
        await refresh();
      } catch (failure) { setError(errorMessage(failure)); } finally { setBusy(false); }
    }}><Trash2 size={15} aria-hidden="true" /> Corbeille</button>
    {error && <span role="alert" className="error-text">{error}</span>}
  </span>;
}
