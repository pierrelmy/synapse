import { Archive, FileDown, FileUp } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { errorMessage } from "../../api/registry";
import { workspace, type BackupPreview } from "../../api/workspace";
import { AnimatedNumber } from "../../ui/AnimatedNumber";
import { PageHeading } from "../../ui/PageHeading";
import { useDateTime } from "../appearance/dateTime";
import "./workspace.css";

function missingAttachments(count: number) {
  return count === 1 ? "1 pièce jointe manquante" : `${count} pièces jointes manquantes`;
}

export function Backups() {
  const cache = useQueryClient();
  const { formatInstant } = useDateTime();
  const [preview, setPreview] = useState<BackupPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  async function run(operation: () => Promise<void>) {
    setBusy(true); setError(""); setStatus("");
    try { await operation(); }
    catch (error) { setError(errorMessage(error)); }
    finally { setBusy(false); }
  }

  return <>
    <PageHeading title="Sauvegardes" description="Exporte ou restaure une archive avec tes projets, cours, évaluations et documents." />
    <section className="hub-panel">
      <div className="hub-actions">
        <button className="button button-primary" type="button" disabled={busy || preview !== null}
          onClick={() => void run(async () => {
            if (await workspace.exportBackup()) setStatus("Sauvegarde exportée.");
          })}><FileDown size={16} aria-hidden="true" /> Exporter</button>
        <button className="button" type="button" disabled={busy || preview !== null}
          onClick={() => void run(async () => {
            setPreview(await workspace.inspectBackup());
            setConfirmed(false);
          })}><FileUp size={16} aria-hidden="true" /> Ouvrir une archive</button>
      </div>
      {preview && <div className="backup-preview">
        <h2><Archive size={16} aria-hidden="true" /> Contenu de l’archive</h2>
        {preview.metadata && <dl>
          <div>
            <dt>Archive créée le</dt>
            <dd><time dateTime={preview.metadata.createdAt}>{formatInstant(new Date(preview.metadata.createdAt))}</time></dd>
          </div>
          <div><dt>Version de Synapse</dt><dd>{preview.metadata.appVersion}</dd></div>
        </dl>}
        <dl>
          {([
            ["Sessions", preview.sessions], ["Projets", preview.projects], ["Tâches", preview.tasks],
            ["Cours", preview.courses], ["Séances et séries", preview.meetings], ["Évaluations", preview.grades],
            ["Documents", preview.documents], ["Pièces jointes incluses", preview.attachments],
          ] as const).map(([label, count]) => <div key={label}><dt>{label}</dt><dd><AnimatedNumber value={count} /></dd></div>)}
        </dl>
        {preview.missingAttachments > 0 && <p className="error-text">
          Cette copie de récupération signale {missingAttachments(preview.missingAttachments)}.
          Les fiches des documents concernés ont été conservées.
        </p>}
        <p>La restauration remplace les données locales. Synapse crée une copie de récupération avant de les remplacer et met la synchronisation en pause.</p>
        <label className="backup-confirm"><input type="checkbox" checked={confirmed} disabled={busy}
          onChange={(event) => setConfirmed(event.target.checked)} /> Remplacer mes données locales</label>
        <div className="hub-actions">
          <button className="button" type="button" disabled={busy} onClick={() => void run(async () => {
            await workspace.discardBackup(preview.token); setPreview(null);
          })}>Annuler</button>
          <button className="button button-primary" type="button" disabled={busy || !confirmed}
            onClick={() => void run(async () => {
              const outcome = await workspace.restoreBackup(preview.token);
              setPreview(null);
              setStatus(outcome.missingRecoveryAttachments > 0
                ? `Sauvegarde restaurée. La copie de récupération créée avant la restauration indique ${missingAttachments(outcome.missingRecoveryAttachments)}.`
                : "Sauvegarde restaurée.");
              window.dispatchEvent(new Event("synapse-data-changed"));
              await cache.invalidateQueries();
            })}>Restaurer</button>
        </div>
      </div>}
      {busy && <p role="status" className="quiet-text">Opération en cours…</p>}
      {status && <p role="status" className="quiet-text">{status}</p>}
      {error && <p role="alert" className="error-text">{error}</p>}
    </section>
  </>;
}
