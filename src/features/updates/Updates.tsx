import { skipToken, useQuery } from "@tanstack/react-query";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Download, ExternalLink, RefreshCw } from "lucide-react";
import { useState } from "react";
import Markdown from "react-markdown";
import { PageHeading } from "../../ui/PageHeading";
import { loadChangelog, releasePage, releasesPage } from "./changelog";
import type { UpdatesState } from "./useUpdates";
import "./updates.css";

export function Updates({ updates }: { updates: UpdatesState }) {
  const { version, pendingUpdate, state, restartError, checkForUpdate, install, restart } = updates;
  const [linkError, setLinkError] = useState(false);
  const busy = state.kind === "checking" || state.kind === "downloading" || state.kind === "installing";
  const available = pendingUpdate?.version;
  const notes = useQuery({
    queryKey: ["release-notes", version, available],
    queryFn: version && available ? ({ signal }) => loadChangelog(version, available, signal) : skipToken,
    staleTime: 5 * 60_000,
    retry: false,
    networkMode: "always",
  });

  async function openRelease(url: string) {
    setLinkError(false);
    try {
      await openUrl(url);
    } catch {
      setLinkError(true);
    }
  }

  return <>
    <PageHeading title="Mise à jour">
      <button type="button" className="button" disabled={busy || state.kind === "ready"}
        onClick={() => void checkForUpdate()}>
        <RefreshCw size={16} aria-hidden="true" /> Vérifier à nouveau
      </button>
    </PageHeading>
    <section className="update-summary" aria-label="Versions de Synapse">
      <dl className="update-versions">
        <div><dt>Version installée</dt><dd>{version}</dd></div>
        <div><dt>Version disponible</dt><dd>{available ?? "—"}</dd></div>
      </dl>
      {state.kind === "checking" && <p role="status">Vérification des mises à jour…</p>}
      {state.kind === "current" && <p role="status">Synapse est à jour.</p>}
      {state.kind === "error" && <p className="error-text" role="alert">{state.message}</p>}
      {state.kind === "downloading" && <div className="update-progress">
        <label htmlFor="update-download">Téléchargement…{state.percent === null ? "" : ` ${state.percent} %`}</label>
        <progress id="update-download" max={100} value={state.percent ?? undefined} />
      </div>}
      {state.kind === "installing" && <p role="status">Installation de la mise à jour…</p>}
      {state.kind === "ready" && <p role="status">Mise à jour installée. Redémarrage de Synapse…</p>}
      {restartError && <p className="error-text" role="alert">
        Le redémarrage automatique a échoué. Tu peux redémarrer Synapse manuellement.
      </p>}
      <div className="hub-actions">
        {available && state.kind !== "ready" && <button type="button" className="button button-primary"
          disabled={busy} onClick={() => void install()}>
          <Download size={16} aria-hidden="true" /> Installer et redémarrer
        </button>}
        {restartError && <button type="button" className="button button-primary" onClick={() => void restart()}>
          Redémarrer Synapse
        </button>}
        <button type="button" className="button" onClick={() => void openRelease(releasesPage)}>
          <ExternalLink size={15} aria-hidden="true" /> Voir le changelog sur GitHub
        </button>
      </div>
      {linkError && <p role="alert" className="error-text">Impossible d’ouvrir GitHub dans le navigateur.</p>}
    </section>

    {available && <section className="update-changelog" aria-labelledby="update-changelog-heading">
      <h2 id="update-changelog-heading">Notes de version</h2>
      {notes.isPending && <p className="quiet-text" role="status">Chargement du changelog…</p>}
      {notes.isError && <div className="hub-actions">
        <p role="alert" className="error-text">Impossible de charger le changelog complet.</p>
        <button type="button" className="button" onClick={() => void notes.refetch()}>Réessayer le changelog</button>
      </div>}
      {notes.data?.map(({ version: release, body }) => <article className="update-release" key={release}>
        <header>
          <h3>Version {release}</h3>
          <button type="button" className="button" aria-label={`Voir la version ${release} sur GitHub`}
            onClick={() => void openRelease(releasePage(release))}>
            <ExternalLink size={14} aria-hidden="true" /> GitHub
          </button>
        </header>
        {body ? <Markdown skipHtml disallowedElements={["a", "img"]} unwrapDisallowed>{body}</Markdown> :
          <p className="quiet-text">Aucune note pour cette version.</p>}
      </article>)}
      {notes.data?.length === 0 && <p className="quiet-text">Aucune note de version publiée dans cet intervalle.</p>}
    </section>}
  </>;
}
