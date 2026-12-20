import { type Mock, vi } from "vitest";

import type { OfflineHooks } from "../api/ApiClient";

/** A phone that has been set up to work offline and currently has no signal. */
export function offlineHooks(): Omit<OfflineHooks, "enqueue"> & {
  readonly enqueue: Mock<OfflineHooks["enqueue"]>;
} {
  return {
    active: true,
    knownOffline: true,
    remember: vi.fn(),
    recall: vi.fn(() => Promise.resolve(undefined)),
    noteNetworkFailure: vi.fn(),
    noteReachable: vi.fn(),
    enqueue: vi.fn(() => Promise.resolve()),
  };
}
