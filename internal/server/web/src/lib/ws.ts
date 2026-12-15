import { useCallback, useEffect, useRef, useState } from "react";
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

export interface UseMonitorSocketOptions {
  scope: SocketScope;
  enabled?: boolean;
}

export interface UseMonitorSocketResult {
  snapshot: Snapshot | null;
  nodes: NodeView[];
  status: SocketStatus;
  statusDetail: SocketStatusDetail;
  lastUpdatedAt: number | null;
  reconnect: () => void;
  applySnapshot: (next: Snapshot) => void;
}

export function useMonitorSocket({
  scope,
  enabled = true,
}: UseMonitorSocketOptions): UseMonitorSocketResult {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [status, setStatus] = useState<SocketStatus>(enabled ? "connecting" : "idle");
  const [statusDetail, setStatusDetail] = useState<SocketStatusDetail>({});
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const connRef = useRef<MonitorSocketConnection | null>(null);

  const applySnapshot = useCallback((next: Snapshot) => {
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
      },
      onStatus: (nextStatus, detail) => {
        setStatus(nextStatus);
        setStatusDetail(detail || {});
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
    nodes: snapshot?.nodes ?? [],
    status: enabled ? status : "idle",
    statusDetail: enabled ? statusDetail : {},
    lastUpdatedAt,
    reconnect,
    applySnapshot,
  };
}
