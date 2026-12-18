import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useOutletContext } from "react-router-dom";
import { planning } from "../../api/planning";
import type { Project } from "../../api/registry";

const planningKey = (projectId: string) => ["planning", projectId];

export function usePlanningProject() {
  return useOutletContext<Project>();
}

export function usePlanning(projectId: string) {
  return useQuery({
    queryKey: planningKey(projectId),
    queryFn: () => planning.get(projectId),
    networkMode: "always",
    retry: false,
  });
}

export function usePlanningMutation<T>(projectId: string) {
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (operation: () => Promise<T>) => operation(),
    networkMode: "always",
    onSuccess: () => Promise.all([
      cache.invalidateQueries({ queryKey: planningKey(projectId) }),
      cache.invalidateQueries({ queryKey: ["deadlines"] }),
    ]),
  });
}
