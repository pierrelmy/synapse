import { useEffect, useState } from "react";

type ReadState<T> =
  | { status: "loading" }
  | { status: "ready"; value: T }
  | { status: "error"; error: unknown };

export function useRegistryRead<T>(read: () => Promise<T>) {
  const [state, setState] = useState<ReadState<T>>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    function load() {
      void read().then(
      (value) => { if (active) setState({ status: "ready", value }); },
      (error: unknown) => { if (active) setState({ status: "error", error }); },
      );
    }
    load();
    window.addEventListener("synapse-data-changed", load);
    return () => { active = false; window.removeEventListener("synapse-data-changed", load); };
  }, [read, attempt]);

  function retry() {
    setState({ status: "loading" });
    setAttempt((current) => current + 1);
  }

  return { state, retry };
}
