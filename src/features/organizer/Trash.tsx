import { useDateTime } from "../appearance/dateTime";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { organizer } from "../../api/organizer";
import { errorMessage } from "../../api/registry";
import { PageHeading } from "../../ui/PageHeading";
import { useRegistryRefresh } from "./Actions";

const names = { project: "Projet", task: "Tâche", document: "Document" } as const;

export function Trash() {
  const { formatDate, dateInZone } = useDateTime();
  const query = useQuery({ queryKey: ["trash"], queryFn: organizer.trash, networkMode: "always", retry: false });
  const refresh = useRegistryRefresh();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  return <>
    <PageHeading title="Corbeille" description="Restaure les projets, tâches et documents avec leurs liens." />
    {query.isError && <p role="alert" className="error-text">{errorMessage(query.error)}</p>}
    {query.isPending && <p role="status">Chargement…</p>}
    {error && <p role="alert" className="error-text">{error}</p>}
    {query.data?.length === 0 && <p className="quiet-text">La corbeille est vide.</p>}
    {query.data?.length ? <ul className="hub-list">{query.data.map((item) => (
      <li className="hub-row" key={`${item.kind}-${item.id}`}>
        <span className="hub-row-name"><strong>{item.title}</strong><small>{names[item.kind]} · {formatDate(dateInZone(new Date(item.deletedAt)))}</small></span>
        <button className="button" type="button" disabled={Boolean(busy)} onClick={async () => {
          setBusy(item.id); setError("");
          try { await organizer.setTrash(item.kind, item.id, false); await refresh(); }
          catch (failure) { setError(errorMessage(failure)); } finally { setBusy(""); }
        }}>Restaurer</button>
      </li>
    ))}</ul> : null}
  </>;
}
