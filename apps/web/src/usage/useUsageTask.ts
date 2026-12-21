import type { UsageTask } from "@stockcontrol/contracts";
import { useEffect, useRef } from "react";

import { usage, type TaskHandle } from "./tracker";

/**
 * Counts a short job that lives inside the component that calls this: started
 * when it appears, finished when `done` is called, and left if it goes away
 * first. Call `done` where the work succeeded, never where it was merely
 * attempted, or a failure would be counted as a success.
 */
export function useUsageTask(task: UsageTask): () => void {
  const handle = useRef<TaskHandle | null>(null);

  useEffect(() => {
    const started = usage.startTask(task);
    handle.current = started;

    return () => {
      started.abandon();
      handle.current = null;
    };
  }, [task]);

  return () => handle.current?.done();
}
