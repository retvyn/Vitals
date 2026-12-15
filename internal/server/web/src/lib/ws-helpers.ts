import type { NodeDeltaPayload, Snapshot } from "./types.ts";

export type SocketScope = "public" | "admin";
export type SocketStatus = "idle" | "connecting" | "open" | "closed";

export interface SocketStatusDetail {
  reconnectFailed?: boolean;
  fallback?: boolean;
}

export interface MonitorSocketConnection {
  close: () => void;
  reconnect: () => void;
  syncSnapshot: (snapshot: Snapshot) => void;
}

export interface MonitorSocketOptions {
  scope: SocketScope;
  onSnapshot: (snapshot: Snapshot) => void;
  onStatus?: (status: SocketStatus, detail?: SocketStatusDetail) => void;
  reconnectDelayMs?: number;
  reconnectMaxDelayMs?: number;
  staleTimeoutMs?: number;
}

export function isKeepalivePayload(payload: unknown): boolean {
  if (!payload || typeof payload !== "object") return false;
  const type = (payload as { type?: unknown }).type;
  return type === "heartbeat" || type === "pong";
}

export function isSnapshotPayload(payload: unknown): payload is Snapshot {
  return Boolean(
    payload && typeof payload === "object" && Array.isArray((payload as Snapshot).nodes)
  );
}

export function isNodeDeltaPayload(payload: unknown): payload is NodeDeltaPayload {
  if (!payload || typeof payload !== "object") return false;
  const candidate = payload as Partial<NodeDeltaPayload>;
  return candidate.type === "node_delta" && Boolean(candidate.node?.stats?.node_id);
}

export function mergeNodeDelta(base: Snapshot | null, delta: NodeDeltaPayload): Snapshot {
  const incoming = delta.node;
  const incomingId = incoming.stats.node_id;
  if (!base) {
    return {
      type: "snapshot",
      generated_at: delta.generated_at ?? Math.floor(Date.now() / 1000),
      nodes: [incoming],
    };
  }
  const idx = base.nodes.findIndex((item) => item.stats.node_id === incomingId);
  const nextNodes =
    idx >= 0
      ? base.nodes.map((item, i) => (i === idx ? incoming : item))
      : [...base.nodes, incoming];
  return {
    ...base,
    generated_at: delta.generated_at ?? base.generated_at,
    nodes: nextNodes,
  };
}

export function sendSocketControl(
  target: WebSocket | null,
  type: "ping" | "pause" | "resume"
): boolean {
  if (!target || target.readyState !== WebSocket.OPEN) return false;
  try {
    target.send(JSON.stringify({ type }));
    return true;
  } catch {
    return false;
  }
}

export function closeSocketQuietly(target: WebSocket | null): void {
  try {
    target?.close();
  } catch {
    // Ignore close errors on already-closed sockets.
  }
}

export function clearTimeoutRef(timer: ReturnType<typeof setTimeout> | null): null {
  if (timer) clearTimeout(timer);
  return null;
}

export function isDocumentHidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

export function bindLifecycleListeners(handlers: {
  onVisibility: () => void;
  onFreeze: () => void;
  onResume: () => void;
  onOnline: () => void;
  onPageHide: () => void;
  onPageShow: (event: PageTransitionEvent) => void;
}): () => void {
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", handlers.onVisibility);
    document.addEventListener("freeze", handlers.onFreeze);
    document.addEventListener("resume", handlers.onResume);
  }
  if (typeof window !== "undefined") {
    window.addEventListener("online", handlers.onOnline);
    window.addEventListener("pagehide", handlers.onPageHide);
    window.addEventListener("pageshow", handlers.onPageShow);
  }
  return () => {
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", handlers.onVisibility);
      document.removeEventListener("freeze", handlers.onFreeze);
      document.removeEventListener("resume", handlers.onResume);
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("online", handlers.onOnline);
      window.removeEventListener("pagehide", handlers.onPageHide);
      window.removeEventListener("pageshow", handlers.onPageShow);
    }
  };
}

export function createLiveLockManager(lockName: string) {
  let controller: AbortController | null = null;
  return {
    acquire() {
      if (controller) return;
      if (typeof navigator === "undefined" || typeof navigator.locks?.request !== "function")
        return;
      try {
        const next = new AbortController();
        controller = next;
        void navigator.locks
          .request(
            lockName,
            { mode: "shared", signal: next.signal },
            () =>
              new Promise<void>((resolve) => {
                if (next.signal.aborted) {
                  resolve();
                  return;
                }
                next.signal.addEventListener("abort", () => resolve(), { once: true });
              })
          )
          .catch(() => {});
      } catch {
        controller = null;
      }
    },
    release() {
      if (!controller) return;
      try {
        controller.abort();
      } catch {
        // Ignore abort errors on release.
      }
      controller = null;
    },
  };
}
