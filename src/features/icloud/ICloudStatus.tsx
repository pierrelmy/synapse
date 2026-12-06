import { useDateTime } from "../appearance/dateTime";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useState } from "react";
import { call, errorMessage, isRecord } from "../../api/registry";
import { AnimatedNumber } from "../../ui/AnimatedNumber";
import { PageHeading } from "../../ui/PageHeading";
import { cloud, cloudKey, type Conflict, type useCloudSync } from "./useCloudSync";
import "../workspace/workspace.css";

const labels = {
  not_configured: "iCloud est indisponible dans cette version de Synapse.",
  available: "Le compte iCloud est accessible.",
  no_account: "Aucun compte iCloud n’est connecté sur cet appareil.",
  restricted: "L’accès à iCloud est restreint sur cet appareil.",
  temporarily_unavailable: "iCloud est temporairement indisponible. Réessaie plus tard.",
  unknown: "Le statut du compte iCloud est indéterminé.",
};

type AccountStatus = keyof typeof labels;
const isStatus = (value: unknown): value is AccountStatus =>
  typeof value === "string" && Object.prototype.hasOwnProperty.call(labels, value);

export function ICloudStatus({ state, sync }: ReturnType<typeof useCloudSync>) {
  const { formatInstant } = useDateTime();
  const cache = useQueryClient();
  const [confirmation, setConfirmation] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const account = useQuery({
    queryKey: ["icloud", "account-status"],
    queryFn: () => call("get_icloud_status", isStatus),
    networkMode: "always",
    retry: false,
  });
  const details = state.data;

  async function update(operation: () => Promise<void>, refreshData = false) {
    setBusy(true); setError("");
    try {
      await operation();
      setConfirmation(false);
      await cache.invalidateQueries({ queryKey: cloudKey });
      if (refreshData) {
        window.dispatchEvent(new Event("synapse-data-changed"));
        await cache.invalidateQueries({ predicate: ({ queryKey }) => queryKey[0] !== "cloud-tick" });
      }
    } catch (error) { setError(errorMessage(error)); } finally { setBusy(false); }
  }

  return <>
    <PageHeading title="iCloud" description="Synchronisation des projets, tâches, jalons, cours et résultats des évaluations." />
    <section className="hub-panel" aria-label="État iCloud">
      <p role="status">{account.isFetching ? "Vérification du statut iCloud…" :
        account.data === undefined ? "Impossible de vérifier le statut iCloud." : labels[account.data]}</p>
      {state.isError && <p role="alert" className="error-text">{errorMessage(state.error)}</p>}
      {details && <>
        <p>{details.enabled ? "Synchronisation automatique activée quand Synapse est au premier plan." :
          "Synchronisation désactivée. Tes données sont enregistrées sur cet appareil."}</p>
        {details.enabled && <p className="quiet-text">
          <AnimatedNumber value={details.pending} /> en attente d’envoi · <AnimatedNumber value={details.blocked} /> en attente d’une relation ou d’une pondération
          {details.lastSync !== null && <> · Dernier échange {formatInstant(new Date(details.lastSync * 1000))}</>}
        </p>}
        {confirmation && <p>Les éléments pris en charge seront envoyés dans l’espace privé de ton compte iCloud.
          Les sessions, les séances et les réglages de calendrier des évaluations restent sur cet appareil.</p>}
        <div className="hub-actions">
          {details.enabled ? <>
            <button type="button" className="button button-primary" disabled={busy || sync.isFetching}
              onClick={() => void sync.refetch()}><RefreshCw size={15} aria-hidden="true" /> {sync.isFetching ? "Synchronisation…" : "Synchroniser"}</button>
            <button type="button" className="button" disabled={busy} onClick={() => void update(() => cloud.enable(false))}>Mettre en pause</button>
          </> : confirmation ? <>
            <button type="button" className="button button-primary" disabled={busy}
              onClick={() => void update(() => cloud.enable(true))}>Activer et synchroniser</button>
            <button type="button" className="button" disabled={busy} onClick={() => setConfirmation(false)}>Annuler</button>
          </> : <button type="button" className="button button-primary" disabled={busy || account.data !== "available"}
            onClick={() => setConfirmation(true)}>Activer la synchronisation</button>}
          {!details.enabled && <button type="button" className="button" disabled={account.isFetching}
            onClick={() => void account.refetch()}>Actualiser l’état</button>}
        </div>
      </>}
      {error && <p role="alert" className="error-text">{error}</p>}
      {sync.isError && details?.enabled && <p role="alert" className="error-text">{errorMessage(sync.error)}</p>}
    </section>
    {details && details.conflicts.length > 0 && <section className="hub-section cloud-conflicts">
      <h2>Conflits à résoudre</h2>
      {details.conflicts.map((conflict) => <div className="hub-panel" key={`${conflict.kind}-${conflict.id}`}>
        <div className="cloud-versions">
          <Version label="Cet appareil" payload={conflict.local} />
          <Version label="iCloud" payload={conflict.remote} />
        </div>
        <div className="hub-actions">
          <button type="button" className="button" disabled={busy} onClick={() => void update(() => cloud.resolve(conflict, true), true)}>Garder cet appareil</button>
          <button type="button" className="button" disabled={busy} onClick={() => void update(() => cloud.resolve(conflict, false), true)}>Garder iCloud</button>
        </div>
      </div>)}
    </section>}
  </>;
}

const fields: Record<string, string> = {
  name: "Nom", title: "Titre", description: "Description", repositoryUrl: "Dépôt", accent: "Couleur",
  status: "Statut", dueDate: "Échéance", startDate: "Début", passThreshold: "Seuil de passage",
  score: "Résultat", weight: "Pondération", target: "Lien", parentId: "Tâche parente", milestoneId: "Jalon",
};

function Version({ label, payload }: { label: string; payload: Conflict["local"] }) {
  return <div><h3>{label}</h3>
    {payload === null ? <p>Suppression</p> : <dl>
      {Object.entries(payload).filter(([key]) => key in fields).map(([key, value]) => <div key={key}>
        <dt>{fields[key]}</dt><dd>{value === null || value === "" ? "—" :
          typeof value === "number" ? `${value / 100} %` :
            isRecord(value) ? `${value.kind ?? "Élément"} · ${value.id ?? ""}` : String(value)}</dd>
      </div>)}
    </dl>}
  </div>;
}
