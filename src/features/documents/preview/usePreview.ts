import { useEffect, useState } from "react";
import { errorMessage } from "../../../api/registry";
import { PreviewError } from "./source";

export function usePreview<T>(
  load: (signal: AbortSignal) => Promise<T>,
  fail: (message?: string) => void,
  dispose?: (result: T) => void,
) {
  const [result, setResult] = useState<T>();
  useEffect(() => {
    const controller = new AbortController();
    let value: T | undefined;
    void load(controller.signal).then((loaded) => {
      if (controller.signal.aborted) {
        dispose?.(loaded);
      } else {
        value = loaded;
        setResult(loaded);
      }
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) fail(error instanceof PreviewError ? error.message : errorMessage(error));
    });
    return () => {
      controller.abort();
      if (value !== undefined) dispose?.(value);
    };
  }, [load, fail, dispose]);
  return result;
}
