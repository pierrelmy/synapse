import { Search } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import type { NavigationCommand } from "./navigation";

const CommandPaletteContent = lazy(() => import("./CommandPaletteContent"));

export function CommandPalette({ commands }: { commands: readonly NavigationCommand[] }) {
  const [state, setState] = useState<"unopened" | "open" | "closed">("unopened");
  const open = state === "open";
  const isMac = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);

  useEffect(() => {
    function toggle(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey ||
          event.key.toLowerCase() !== "k" || event.repeat) return;
      event.preventDefault();
      // The library also uses Ctrl+K for its list, so handle the app shortcut first.
      event.stopPropagation();
      setState((current) => current === "open" ? "closed" : "open");
    }
    window.addEventListener("keydown", toggle, true);
    return () => window.removeEventListener("keydown", toggle, true);
  }, []);

  return <>
    <button className="command-trigger" type="button" aria-haspopup="dialog" aria-expanded={open}
      aria-keyshortcuts="Meta+K Control+K" onClick={() => setState("open")}>
      <Search size={16} aria-hidden="true" /><span>Rechercher</span><kbd>{isMac ? "⌘ K" : "Ctrl K"}</kbd>
    </button>
    {state !== "unopened" && <Suspense fallback={null}>
      <CommandPaletteContent commands={commands} open={open} onChangeOpen={(next) => setState(next ? "open" : "closed")} />
    </Suspense>}
  </>;
}
