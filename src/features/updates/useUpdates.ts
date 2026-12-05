import { BundleType, getBundleType, getVersion } from "@tauri-apps/api/app";
import { isTauri } from "@tauri-apps/api/core";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { useEffect, useRef, useState } from "react";

type UpdateState =
  | { kind: "checking"; update?: Update }
  | { kind: "current" }
  | { kind: "available"; update: Update }
  | { kind: "downloading"; update: Update; percent: number | null }
  | { kind: "installing" | "ready"; update: Update }
  | { kind: "error"; update?: Update; message: string };

export function useUpdates() {
  const [version, setVersion] = useState<string>();
  const [state, setState] = useState<UpdateState>({ kind: "checking" });
  const [restartError, setRestartError] = useState(false);
  const started = useRef(false);
  const busy = useRef(false);
  const pending = useRef<Update | null>(null);

  async function checkForUpdate() {
    if (busy.current) return;
    busy.current = true;
    setState({ kind: "checking", update: pending.current ?? undefined });
    try {
      const next = await check({ timeout: 10_000 });
      void pending.current?.close().catch(() => undefined);
      pending.current = next;
      setState(next ? { kind: "available", update: next } : { kind: "current" });
    } catch {
      setState({ kind: "error", update: pending.current ?? undefined,
        message: "Impossible de vérifier les mises à jour. Réessaie lorsque la connexion est disponible." });
    } finally {
      busy.current = false;
    }
  }

  useEffect(() => {
    if (started.current || import.meta.env.DEV || !isTauri()) return;
    started.current = true;
    void (async () => {
      try {
        if (await getBundleType() !== BundleType.App) return;
        setVersion(await getVersion());
        await checkForUpdate();
      } catch {
        // Development binaries and other platforms may not have a macOS bundle.
      }
    })();
  }, []);

  async function restart() {
    setRestartError(false);
    try {
      await relaunch();
    } catch {
      setRestartError(true);
    }
  }

  async function install() {
    const update = pending.current;
    if (!update || busy.current || state.kind === "ready") return;
    busy.current = true;
    setState({ kind: "downloading", update, percent: null });
    let total: number | undefined;
    let downloaded = 0;
    try {
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") total = event.data.contentLength;
        if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          setState({ kind: "downloading", update,
            percent: total ? Math.min(100, Math.floor(downloaded / total * 100)) : null });
        }
        if (event.event === "Finished") setState({ kind: "installing", update });
      }, { timeout: 120_000 });
      setState({ kind: "ready", update });
      await restart();
    } catch {
      setState({ kind: "error", update,
        message: "La mise à jour n’a pas pu être installée. Réessaie ou télécharge le DMG depuis GitHub." });
    } finally {
      busy.current = false;
    }
  }

  const pendingUpdate = "update" in state ? state.update : undefined;
  return { version, state, pendingUpdate, restartError, checkForUpdate, install, restart };
}

export type UpdatesState = ReturnType<typeof useUpdates>;
