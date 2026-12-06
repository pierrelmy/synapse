import { useQuery, useQueryClient } from "@tanstack/react-query";
import { action, call, isRecord } from "../../api/registry";

type Payload = Record<string, unknown> | null;
export type Conflict = { kind: string; id: string; local: Payload; remote: Payload; version: string };
export type CloudState = {
  enabled: boolean; bound: boolean; pending: number; blocked: number;
  conflicts: Conflict[]; lastSync: number | null; received: boolean;
};

function isConflict(v: unknown): v is Conflict {
  return isRecord(v) && typeof v.kind === "string" && typeof v.id === "string" &&
    typeof v.version === "string" && (v.local === null || isRecord(v.local)) && (v.remote === null || isRecord(v.remote));
}

function isState(v: unknown): v is CloudState {
  return isRecord(v) && typeof v.enabled === "boolean" && typeof v.bound === "boolean" &&
    typeof v.pending === "number" && typeof v.blocked === "number" &&
    (typeof v.lastSync === "number" || v.lastSync === null) && typeof v.received === "boolean" &&
    Array.isArray(v.conflicts) && v.conflicts.every(isConflict);
}

export const cloudKey = ["cloud-state"];
const tickKey = ["cloud-tick"];

export const cloud = {
  status: () => call("cloud_status", isState),
  enable: (enabled: boolean) => action("cloud_enable", { enabled }),
  tick: () => call("cloud_sync", isState),
  resolve: (conflict: Conflict, keepLocal: boolean) =>
    action("cloud_resolve", { kind: conflict.kind, id: conflict.id, version: conflict.version, keepLocal }),
};

export function useCloudSync() {
  const cache = useQueryClient();
  const state = useQuery({ queryKey: cloudKey, queryFn: cloud.status, networkMode: "always", retry: false });
  const sync = useQuery({
    queryKey: tickKey,
    enabled: state.data?.enabled === true,
    refetchInterval: 45_000,
    networkMode: "always",
    retry: false,
    queryFn: async () => {
      const snapshot = await cloud.tick();
      cache.setQueryData(cloudKey, snapshot);
      if (snapshot.received) {
        window.dispatchEvent(new Event("synapse-data-changed"));
        await cache.invalidateQueries({ predicate: ({ queryKey }) => queryKey[0] !== tickKey[0] && queryKey[0] !== cloudKey[0] });
      }
      return snapshot;
    },
  });
  return { state, sync };
}
