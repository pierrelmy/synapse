import { DialogTitle } from "@headlessui/react";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import ReactCmdkModule from "react-cmdk";
import "react-cmdk/dist/cmdk.css";
import { errorMessage } from "../api/registry";
import { workspace } from "../api/workspace";
import type { NavigationCommand } from "./navigation";
import "./command-palette.css";

// react-cmdk's CommonJS entry can be wrapped by the bundler as a default object.
const ReactCmdk = typeof ReactCmdkModule === "function"
  ? ReactCmdkModule
  : (ReactCmdkModule as { default: typeof ReactCmdkModule }).default;

const normalize = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("fr");

export default function CommandPaletteContent({ open, onChangeOpen, commands }: {
  open: boolean; onChangeOpen: (open: boolean) => void; commands: readonly NavigationCommand[];
}) {
  const [query, setQuery] = useState("");
  const [term, setTerm] = useState("");
  const [selected, setSelected] = useState(0);
  const navigate = useNavigate();
  const needle = query.trim();
  const terms = needle ? normalize(needle).split(/\s+/) : [];
  const matches = commands.filter(({ label, keywords }) => {
    const text = normalize(`${label} ${keywords ?? ""}`);
    return terms.every((term) => text.includes(term));
  });
  const remote = useQuery({
    queryKey: ["search", term], queryFn: () => workspace.search(term),
    enabled: open && Boolean(term), networkMode: "always", retry: false, gcTime: 60_000,
  });
  const hits = needle && needle === term ? remote.data ?? [] : [];
  const searching = Boolean(needle) && (needle !== term || remote.isFetching);
  const count = hits.length + matches.length;
  const current = Math.min(selected, Math.max(0, count - 1));

  useEffect(() => {
    const pending = window.setTimeout(() => setTerm(needle), 130);
    return () => window.clearTimeout(pending);
  }, [needle]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setTerm("");
      setSelected(0);
    }
  }, [open]);

  function itemProps(index: number, path: string) {
    return {
      index,
      className: index === current ? "synapse-command-item synapse-command-selected" : "synapse-command-item",
      showType: false,
      type: "button" as const,
      onFocus: () => setSelected(index),
      onPointerMove: (event: React.PointerEvent) => {
        if (event.pointerType === "mouse") setSelected(index);
      },
      onClick: () => navigate(path),
    };
  }

  return (
    <ReactCmdk isOpen={open} onChangeOpen={onChangeOpen} search={query}
      onChangeSearch={(value) => { setQuery(value.slice(0, 100)); setSelected(0); }}
      selected={current} onChangeSelected={setSelected}
      placeholder="Page, projet, cours, évaluation…" page="root"
      footer={<div className="synapse-command-labels">
        <DialogTitle>Recherche globale</DialogTitle>
        <label htmlFor="command-palette-search-input">Rechercher dans Synapse</label>
      </div>}>
      <ReactCmdk.Page id="root">
        {hits.length > 0 && <ReactCmdk.List heading="Résultats">
          {hits.map((hit, index) => (
            <ReactCmdk.ListItem key={hit.path} {...itemProps(index, hit.path)}>
              <span className="command-hit"><strong>{hit.title}</strong><small>{hit.kind}{hit.context && ` · ${hit.context}`}</small></span>
            </ReactCmdk.ListItem>
          ))}
        </ReactCmdk.List>}
        {matches.length > 0 && <ReactCmdk.List heading="Navigation">
          {matches.map(({ path, label, icon: Icon }, index) => (
            <ReactCmdk.ListItem key={path} icon={Icon} {...itemProps(hits.length + index, path)}>{label}</ReactCmdk.ListItem>
          ))}
        </ReactCmdk.List>}
        {searching && <p className="synapse-command-feedback" role="status">Recherche…</p>}
        {!searching && needle === term && remote.isError ? (
          <p className="synapse-command-feedback" role="alert">{errorMessage(remote.error)}</p>
        ) : !searching && count === 0 && <p className="synapse-command-feedback" role="status">Aucun résultat.</p>}
      </ReactCmdk.Page>
    </ReactCmdk>
  );
}
