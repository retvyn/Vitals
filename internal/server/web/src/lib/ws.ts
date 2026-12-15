import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import type { NodeView, Snapshot } from "./types.ts";
import { connectMonitorSocket } from "./ws-client.ts";
import {
  mergeNodeDelta,
  type MonitorSocketConnection,
  type MonitorSocketOptions,
  type SocketScope,
  type SocketStatus,
  type SocketStatusDetail,
} from "./ws-helpers.ts";

export {
  connectMonitorSocket,
  mergeNodeDelta,
  type MonitorSocketConnection,
  type MonitorSocketOptions,
  type SocketScope,
  type SocketStatus,
  type SocketStatusDetail,
};

interface UseMonitorSocketOptions {
  scope: SocketScope;
  enabled?: boolean;
  onSnapshot?: (snapshot: Snapshot) => void;
}

interface UseMonitorSocketResult {
  snapshot: Snapshot | null;
  nodes: NodeView[];
  status: SocketStatus;
  statusDetail: SocketStatusDetail;
  lastUpdatedAt: number | null;
  reconnect: () => void;
  applySnapshot: (next: Snapshot) => void;
}

const EMPTY_NODES: NodeView[] = [];
const EMPTY_STATUS_DETAIL: SocketStatusDetail = {};

export function useMonitorSocket({
  scope,
  enabled = true,
  onSnapshot,
}: UseMonitorSocketOptions): UseMonitorSocketResult {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [status, setStatus] = useState<SocketStatus>(enabled ? "connecting" : "idle");
  const [statusDetail, setStatusDetail] = useState<SocketStatusDetail>(EMPTY_STATUS_DETAIL);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const connRef = useRef<MonitorSocketConnection | null>(null);
  const handleSnapshot = useEffectEvent((next: Snapshot) => {
    onSnapshot?.(next);
  });

  const applySnapshot = useCallback((next: Snapshot) => {
    connRef.current?.syncSnapshot(next);
    setSnapshot(next);
    setLastUpdatedAt(Date.now());
  }, []);

  useEffect(() => {
    if (!enabled) {
      connRef.current?.close();
      connRef.current = null;
      return;
    }
    const conn = connectMonitorSocket({
      scope,
      onSnapshot: (next) => {
        setSnapshot(next);
        setLastUpdatedAt(Date.now());
        handleSnapshot(next);
      },
      onStatus: (nextStatus, detail) => {
        setStatus(nextStatus);
        setStatusDetail((prev) => {
          if (!detail || Object.keys(detail).length === 0) {
            return prev === EMPTY_STATUS_DETAIL ? prev : EMPTY_STATUS_DETAIL;
          }
          return detail;
        });
      },
    });
    connRef.current = conn;
    return () => {
      conn.close();
      if (connRef.current === conn) {
        connRef.current = null;
      }
    };
  }, [scope, enabled]);

  const reconnect = useCallback(() => {
    connRef.current?.reconnect();
  }, []);

  return {
    snapshot,
    nodes: snapshot?.nodes ?? EMPTY_NODES,
    status: enabled ? status : "idle",
    statusDetail: enabled ? statusDetail : EMPTY_STATUS_DETAIL,
    lastUpdatedAt,
    reconnect,
    applySnapshot,
  };
}
