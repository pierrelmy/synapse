import { Download } from "lucide-react";
import { useState } from "react";
import { organizer } from "../../api/organizer";
import { errorMessage } from "../../api/registry";

export function SessionExport({ session }: { session: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  async function download() {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      if (await organizer.export("csv", null, session)) setStatus("Relevé exporté.");
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return <div className="session-export">
    <button type="button" className="button" disabled={busy} onClick={() => void download()}>
      <Download size={15} aria-hidden="true" /> Exporter le relevé CSV
    </button>
    {error && <small role="alert" className="error-text">{error}</small>}
    {status && <small role="status" className="quiet-text">{status}</small>}
  </div>;
}
