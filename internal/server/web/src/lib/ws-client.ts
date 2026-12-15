import {
  buildSocketURL,
  fetchPublicSnapshot,
  fetchSessionStatus,
  notifyAdminUnauthorized,
  setStoredAdminToken,
} from "./api.ts";
import type { Snapshot } from "./types.ts";
import {
  bindLifecycleListeners,
  clearTimeoutRef,
  closeSocketQuietly,
  createLiveLockManager,
  isDocumentHidden,
  isKeepalivePayload,
  isNodeDeltaPayload,
  isSnapshotPayload,
  mergeNodeDelta,
  sendSocketControl,
  type MonitorSocketConnection,
  type MonitorSocketOptions,
  type SocketStatus,
  type SocketStatusDetail,
} from "./ws-helpers.ts";

const DEFAULT_STALE_TIMEOUT_MS = 45_000;
const DEFAULT_PROBE_TIMEOUT_MS = 5_000;
const WAKE_PROBE_MIN_SILENCE_MS = 5_000;
const STUCK_CONNECTING_TIMEOUT_MS = 8_000;
const PUBLIC_FALLBACK_POLL_MS = 10_000;

export function connectMonitorSocket(options: MonitorSocketOptions): MonitorSocketConnection {
  const { scope } = options;
  const reconnectDelayMs = Math.max(0, Number(options.reconnectDelayMs ?? 1000));
  const reconnectMaxDelayMs = Math.max(
    reconnectDelayMs,
    Number(options.reconnectMaxDelayMs ?? 8000)
  );
  const staleTimeoutMs = Math.max(1000, Number(options.staleTimeoutMs ?? DEFAULT_STALE_TIMEOUT_MS));
  const probeTimeoutMs = Math.min(DEFAULT_PROBE_TIMEOUT_MS, staleTimeoutMs);

  let closed = false;

  const emitStatus = (status: SocketStatus, detail?: SocketStatusDetail) => {
    try {
      options.onStatus?.(status, detail);
    } catch {
      // Never break reconnect loop on subscriber errors.
    }
  };

  let nextReconnectDelayMs = reconnectDelayMs;
  let socket: WebSocket | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let connectingTimer: ReturnType<typeof setTimeout> | null = null;
  let staleTimer: ReturnType<typeof setTimeout> | null = null;
  let probeTimer: ReturnType<typeof setTimeout> | null = null;
  let publicFallbackTimer: ReturnType<typeof setInterval> | null = null;
  let pendingDeltaFlush: number | ReturnType<typeof setTimeout> | null = null;
  let pendingDeltaUsesRaf = false;
  let lastSnapshot: Snapshot | null = null;
  let lastMessageAt = 0;
  let connectStartedAt = 0;
  let hasClosedOnce = false;
  let hasReceivedInitialSnapshot = false;
  let pausedOnServer = false;
  let pageHidden = false;
  let sessionCheckInFlight = false;
  const liveLock = createLiveLockManager(`vitals-${scope}-live-ws`);

  const cancelPendingDeltaFlush = () => {
    if (pendingDeltaFlush === null) return;
    if (pendingDeltaUsesRaf && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(pendingDeltaFlush as number);
    } else {
      clearTimeout(pendingDeltaFlush as ReturnType<typeof setTimeout>);
    }
    pendingDeltaFlush = null;
    pendingDeltaUsesRaf = false;
  };

  const scheduleDeltaFlush = () => {
    if (pendingDeltaFlush !== null) return;
    const flush = () => {
      pendingDeltaFlush = null;
      pendingDeltaUsesRaf = false;
      if (!closed && lastSnapshot) {
        options.onSnapshot(lastSnapshot);
      }
    };
    if (typeof requestAnimationFrame === "function") {
      pendingDeltaUsesRaf = true;
      pendingDeltaFlush = requestAnimationFrame(flush);
    } else {
      pendingDeltaUsesRaf = false;
      pendingDeltaFlush = setTimeout(flush, 16);
    }
  };

  const clearSocketTimers = () => {
    connectingTimer = clearTimeoutRef(connectingTimer);
    staleTimer = clearTimeoutRef(staleTimer);
    probeTimer = clearTimeoutRef(probeTimer);
  };

  const stopPublicFallback = () => {
    if (publicFallbackTimer) {
      clearInterval(publicFallbackTimer);
      publicFallbackTimer = null;
    }
  };

  const pollPublicSnapshot = () => {
    if (closed || scope !== "public") return;
    void fetchPublicSnapshot()
      .then((snap) => {
        if (closed) return;
        if (hasReceivedInitialSnapshot && socket?.readyState === WebSocket.OPEN) return;
        if (
          lastSnapshot &&
          Number(lastSnapshot.generated_at || 0) > Number(snap.generated_at || 0)
        ) {
          return;
        }
        cancelPendingDeltaFlush();
        lastSnapshot = snap;
        hasReceivedInitialSnapshot = true;
        options.onSnapshot(snap);
      })
      .catch(() => {});
  };

  const startPublicFallback = () => {
    if (closed || scope !== "public" || publicFallbackTimer) return;
    pollPublicSnapshot();
    publicFallbackTimer = setInterval(() => {
      if (!closed && !isDocumentHidden()) pollPublicSnapshot();
    }, PUBLIC_FALLBACK_POLL_MS);
  };

  const scheduleReconnect = () => {
    if (closed || pageHidden || reconnectTimer) return;
    const delay = nextReconnectDelayMs;
    nextReconnectDelayMs =
      reconnectDelayMs === 0
        ? 0
        : Math.min(reconnectMaxDelayMs, Math.max(reconnectDelayMs, nextReconnectDelayMs * 2));
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!closed && !pageHidden) connect();
    }, delay);
  };

  const abortAndReconnect = (target: WebSocket, immediate: boolean) => {
    if (closed || pageHidden || socket !== target) return;
    clearSocketTimers();
    reconnectTimer = clearTimeoutRef(reconnectTimer);
    socket = null;
    pausedOnServer = false;
    closeSocketQuietly(target);
    hasClosedOnce = true;
    emitStatus("closed", { reconnectFailed: false, fallback: scope === "public" });
    if (scope === "public") startPublicFallback();
    if (immediate) {
      nextReconnectDelayMs = reconnectDelayMs;
      connect();
      return;
    }
    scheduleReconnect();
  };

  const armConnectingTimer = (target: WebSocket, timeoutMs = STUCK_CONNECTING_TIMEOUT_MS) => {
    connectingTimer = clearTimeoutRef(connectingTimer);
    if (
      closed ||
      pageHidden ||
      isDocumentHidden() ||
      socket !== target ||
      target.readyState !== WebSocket.CONNECTING
    ) {
      return;
    }
    connectingTimer = setTimeout(
      () => {
        connectingTimer = null;
        if (
          !closed &&
          !pageHidden &&
          !isDocumentHidden() &&
          socket === target &&
          target.readyState === WebSocket.CONNECTING
        ) {
          abortAndReconnect(target, true);
        }
      },
      Math.max(1000, timeoutMs)
    );
  };

  const probeSocket = (target: WebSocket, controlType: "ping" | "resume" = "ping") => {
    if (closed || pageHidden || socket !== target || target.readyState !== WebSocket.OPEN) return;
    if (controlType === "resume") {
      probeTimer = clearTimeoutRef(probeTimer);
      pausedOnServer = false;
    } else if (probeTimer) {
      return;
    }
    if (!sendSocketControl(target, controlType)) {
      abortAndReconnect(target, true);
      return;
    }
    probeTimer = setTimeout(() => {
      probeTimer = null;
      if (!closed && !pageHidden && !isDocumentHidden()) abortAndReconnect(target, true);
    }, probeTimeoutMs);
  };

  const armStaleTimer = (target: WebSocket) => {
    staleTimer = clearTimeoutRef(staleTimer);
    if (closed || pageHidden || isDocumentHidden() || socket !== target) return;
    staleTimer = setTimeout(() => {
      staleTimer = null;
      if (closed || pageHidden || isDocumentHidden() || socket !== target) return;
      if (target.readyState === WebSocket.OPEN) {
        probeSocket(target);
      } else {
        abortAndReconnect(target, true);
      }
    }, staleTimeoutMs);
  };

  const verifyAdminSession = () => {
    if (closed || scope !== "admin" || sessionCheckInFlight) return;
    sessionCheckInFlight = true;
    void fetchSessionStatus()
      .then((res) => {
        if (!closed && res && res.authenticated === false) {
          setStoredAdminToken("");
          notifyAdminUnauthorized();
          closeConnection();
        }
      })
      .catch(() => {})
      .finally(() => {
        sessionCheckInFlight = false;
      });
  };

  const handleMessage = (current: WebSocket, event: MessageEvent) => {
    if (closed || socket !== current) return;
    lastMessageAt = Date.now();
    probeTimer = clearTimeoutRef(probeTimer);
    try {
      const payload = JSON.parse(String(event.data)) as unknown;
      if (isSnapshotPayload(payload)) {
        cancelPendingDeltaFlush();
        lastSnapshot = payload;
        hasReceivedInitialSnapshot = true;
        options.onSnapshot(payload);
      } else if (isNodeDeltaPayload(payload)) {
        lastSnapshot = mergeNodeDelta(lastSnapshot, payload);
        hasReceivedInitialSnapshot = true;
        scheduleDeltaFlush();
      } else if (!isKeepalivePayload(payload)) {
        // Ignore unknown message shapes
      }
    } catch {
      // Ignore malformed JSON frames
    }
    if (!isDocumentHidden() && !pageHidden) armStaleTimer(current);
  };

  const connect = () => {
    if (closed || pageHidden) return;
    reconnectTimer = clearTimeoutRef(reconnectTimer);
    clearSocketTimers();
    let current: WebSocket;
    try {
      current = new WebSocket(buildSocketURL(scope));
    } catch {
      const reconnectFailed = hasClosedOnce;
      hasClosedOnce = true;
      emitStatus("closed", { reconnectFailed, fallback: scope === "public" });
      if (scope === "public") startPublicFallback();
      scheduleReconnect();
      return;
    }

    let opened = false;
    socket = current;
    hasReceivedInitialSnapshot = false;
    pausedOnServer = false;
    connectStartedAt = Date.now();
    armConnectingTimer(current);

    current.addEventListener("open", () => {
      if (closed || socket !== current) return;
      opened = true;
      hasClosedOnce = false;
      pausedOnServer = false;
      lastMessageAt = Date.now();
      nextReconnectDelayMs = reconnectDelayMs;
      connectingTimer = clearTimeoutRef(connectingTimer);
      probeTimer = clearTimeoutRef(probeTimer);
      stopPublicFallback();
      if (!isDocumentHidden() && !pageHidden) armStaleTimer(current);
      emitStatus("open");
    });

    current.addEventListener("message", (event) => handleMessage(current, event));

    current.addEventListener("close", () => {
      if (socket !== current) return;
      clearSocketTimers();
      socket = null;
      pausedOnServer = false;
      if (closed || pageHidden) return;
      verifyAdminSession();
      if (scope === "public") startPublicFallback();
      if (isDocumentHidden()) {
        scheduleReconnect();
        return;
      }
      const reconnectFailed = !opened && hasClosedOnce;
      hasClosedOnce = true;
      emitStatus("closed", { reconnectFailed, fallback: scope === "public" });
      scheduleReconnect();
    });
  };

  const recoverConnection = (forceProbe: boolean, fromWake = false) => {
    if (closed || pageHidden) return;
    if (
      !socket ||
      socket.readyState === WebSocket.CLOSED ||
      socket.readyState === WebSocket.CLOSING
    ) {
      reconnectTimer = clearTimeoutRef(reconnectTimer);
      clearSocketTimers();
      socket = null;
      pausedOnServer = false;
      if (fromWake) emitStatus("closed", { reconnectFailed: false });
      nextReconnectDelayMs = reconnectDelayMs;
      connect();
      return;
    }
    if (socket.readyState === WebSocket.CONNECTING) {
      const age = connectStartedAt > 0 ? Date.now() - connectStartedAt : Number.POSITIVE_INFINITY;
      if (forceProbe || age >= STUCK_CONNECTING_TIMEOUT_MS) {
        abortAndReconnect(socket, true);
        return;
      }
      armConnectingTimer(socket, Math.max(1000, STUCK_CONNECTING_TIMEOUT_MS - age));
      return;
    }
    if (socket.readyState === WebSocket.OPEN) {
      if (pausedOnServer) {
        probeSocket(socket, "resume");
        armStaleTimer(socket);
        return;
      }
      const silenceMs = lastMessageAt > 0 ? Date.now() - lastMessageAt : Number.POSITIVE_INFINITY;
      if (forceProbe || silenceMs >= WAKE_PROBE_MIN_SILENCE_MS) {
        probeSocket(socket);
      } else {
        armStaleTimer(socket);
      }
    }
  };

  const unbindLifecycle = bindLifecycleListeners({
    onVisibility: () => {
      if (isDocumentHidden()) {
        clearSocketTimers();
        return;
      }
      pageHidden = false;
      liveLock.acquire();
      recoverConnection(false, true);
    },
    onFreeze: () => {
      clearSocketTimers();
      reconnectTimer = clearTimeoutRef(reconnectTimer);
      if (socket?.readyState === WebSocket.OPEN && hasReceivedInitialSnapshot && !pausedOnServer) {
        if (sendSocketControl(socket, "pause")) pausedOnServer = true;
      }
    },
    onResume: () => {
      if (isDocumentHidden()) return;
      pageHidden = false;
      liveLock.acquire();
      recoverConnection(false, true);
    },
    onPageHide: () => {
      pageHidden = true;
      pausedOnServer = false;
      liveLock.release();
      cancelPendingDeltaFlush();
      reconnectTimer = clearTimeoutRef(reconnectTimer);
      clearSocketTimers();
      stopPublicFallback();
      const active = socket;
      socket = null;
      closeSocketQuietly(active);
    },
    onPageShow: (event) => {
      if (!event.persisted && !pageHidden) return;
      pageHidden = false;
      liveLock.acquire();
      recoverConnection(false, true);
    },
    onOnline: () => recoverConnection(true),
  });

  const closeConnection = () => {
    if (closed) return;
    closed = true;
    liveLock.release();
    cancelPendingDeltaFlush();
    stopPublicFallback();
    unbindLifecycle();
    reconnectTimer = clearTimeoutRef(reconnectTimer);
    clearSocketTimers();
    const active = socket;
    socket = null;
    pausedOnServer = false;
    closeSocketQuietly(active);
  };

  liveLock.acquire();
  emitStatus("connecting");
  if (scope === "public") pollPublicSnapshot();
  connect();

  const syncSnapshot = (next: Snapshot) => {
    if (closed) return;
    cancelPendingDeltaFlush();
    lastSnapshot = next;
    hasReceivedInitialSnapshot = true;
  };

  return { close: closeConnection, reconnect: () => recoverConnection(true), syncSnapshot };
}
