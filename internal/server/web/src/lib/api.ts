import type {
  AIProviderConfig,
  AdminLogLevel,
  AdminLogsResponse,
  AgentUpdateInfo,
  AlertRule,
  AlertRulePreviewItem,
  ChannelTestResult,
  ConfigImportResponse,
  LoginConfigResponse,
  LoginResponse,
  NodeDeleteResponse,
  NodeProfilePayload,
  NotifyChannel,
  ProbeOverviewRange,
  ProbesOverviewResponse,
  PublicHistoryRangeKey,
  PublicNodeHistoryResponse,
  SettingsUpdate,
  SettingsView,
  Snapshot,
  SystemStatusView,
  SystemUpdateInfo,
} from "./types.ts";
import {
  AdminApiError,
  addAdminUnauthorizedListener,
  adminAppLocation,
  adminFetch,
  adminOAuthLoginLocation,
  apiPath,
  buildSocketURL,
  getStoredAdminToken,
  normalizeBasePath,
  notifyAdminUnauthorized,
  parseErrorMessage,
  publicMonitorPath,
  readAdminBootPayload,
  readPublicApiBase,
  resolvePublicMonitorURL,
  setStoredAdminToken,
  unwrapResponse,
} from "./api-core.ts";

export {
  AdminApiError,
  addAdminUnauthorizedListener,
  adminAppLocation,
  adminOAuthLoginLocation,
  apiPath,
  buildSocketURL,
  getStoredAdminToken,
  normalizeBasePath,
  notifyAdminUnauthorized,
  publicMonitorPath,
  readAdminBootPayload,
  readPublicApiBase,
  resolvePublicMonitorURL,
  setStoredAdminToken,
};

// --- Public API ---

export async function fetchHealth(signal?: AbortSignal): Promise<{ status: string }> {
  const resp = await fetch(apiPath("/api/v1/health", "public"), { cache: "no-store", signal });
  return unwrapResponse<{ status: string }>(resp, "Health check failed");
}

export async function fetchPublicSnapshot(signal?: AbortSignal): Promise<Snapshot> {
  const resp = await fetch(apiPath("/api/v1/public/snapshot", "public"), {
    cache: "no-store",
    signal,
  });
  return unwrapResponse<Snapshot>(resp, "加载公开监控数据失败");
}

export async function fetchPublicNodeHistory(
  nodeID: string,
  range: PublicHistoryRangeKey = "1h",
  signal?: AbortSignal,
): Promise<PublicNodeHistoryResponse> {
  const resp = await fetch(
    apiPath(
      `/api/v1/public/nodes/${encodeURIComponent(nodeID)}/history?range=${encodeURIComponent(range)}`,
      "public",
    ),
    { cache: "no-store", signal },
  );
  return unwrapResponse<PublicNodeHistoryResponse>(resp, "加载节点探测历史失败");
}

// --- Admin Auth API ---

export async function fetchLoginConfig(): Promise<LoginConfigResponse> {
  const resp = await fetch(apiPath("/api/v1/login/config", "admin"));
  return unwrapResponse<LoginConfigResponse>(resp, "加载登录配置失败");
}

export async function fetchSessionStatus(): Promise<{ authenticated: boolean }> {
  const resp = await adminFetch("/api/v1/admin/session");
  return unwrapResponse<{ authenticated: boolean }>(resp, "检测登录会话失败");
}

export async function loginAdmin(
  username: string,
  password: string,
  turnstileToken = "",
): Promise<LoginResponse> {
  const resp = await fetch(apiPath("/api/v1/login", "admin"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ username, password, turnstile_token: turnstileToken }),
  });
  const data = await unwrapResponse<LoginResponse>(resp, "登录失败");
  setStoredAdminToken("session");
  return data;
}

export async function logoutAdmin(): Promise<void> {
  const resp = await fetch(apiPath("/api/v1/logout", "admin"), {
    method: "POST",
    credentials: "same-origin",
  });
  if (!resp.ok) {
    throw new AdminApiError(await parseErrorMessage(resp, "退出登录失败"), resp.status);
  }
  setStoredAdminToken("");
}

// --- Admin Settings & Config Transfer ---

export async function fetchSettings(): Promise<SettingsView> {
  return unwrapResponse<SettingsView>(await adminFetch("/api/v1/admin/settings"), "加载设置失败");
}

export async function saveSettings(payload: SettingsUpdate): Promise<SettingsView> {
  const resp = await adminFetch("/api/v1/admin/settings", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return unwrapResponse<SettingsView>(resp, "保存设置失败");
}

export async function exportConfig(): Promise<{ blob: Blob; disposition: string }> {
  const resp = await adminFetch("/api/v1/admin/config/export");
  if (!resp.ok) {
    throw new AdminApiError(await parseErrorMessage(resp, "导出配置失败"), resp.status);
  }
  return {
    blob: await resp.blob(),
    disposition: resp.headers.get("Content-Disposition") || "",
  };
}

export async function importConfig(payload: Record<string, unknown>): Promise<ConfigImportResponse> {
  const resp = await adminFetch("/api/v1/admin/config/import", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return unwrapResponse<ConfigImportResponse>(resp, "导入配置失败");
}

// --- Admin Nodes, Updates, Logs, Observability ---

export async function fetchNodes(): Promise<Snapshot> {
  return unwrapResponse<Snapshot>(await adminFetch("/api/v1/admin/nodes"), "加载节点失败");
}

export async function saveNodeProfile(
  nodeID: string,
  payload: NodeProfilePayload,
): Promise<{ status: string }> {
  const resp = await adminFetch(`/api/v1/admin/nodes/${encodeURIComponent(nodeID)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return unwrapResponse<{ status: string }>(resp, "保存节点失败");
}

export async function deleteNodeProfile(nodeID: string): Promise<NodeDeleteResponse> {
  const resp = await adminFetch(`/api/v1/admin/nodes/${encodeURIComponent(nodeID)}`, {
    method: "DELETE",
  });
  return unwrapResponse<NodeDeleteResponse>(resp, "删除节点失败");
}

export async function fetchAdminLogs(
  level: AdminLogLevel = "all",
  limit = 300,
): Promise<AdminLogsResponse> {
  const params = new URLSearchParams({ level, limit: String(limit) });
  return unwrapResponse<AdminLogsResponse>(
    await adminFetch(`/api/v1/admin/logs?${params.toString()}`),
    "加载日志失败",
  );
}

export async function fetchSystemStatus(): Promise<SystemStatusView> {
  return unwrapResponse<SystemStatusView>(
    await adminFetch("/api/v1/admin/system/status"),
    "加载主控状态失败",
  );
}

export async function fetchSystemUpdateInfo(force = false): Promise<SystemUpdateInfo> {
  const query = force ? "?force=1" : "";
  return unwrapResponse<SystemUpdateInfo>(
    await adminFetch(`/api/v1/admin/system/update${query}`),
    "获取服务端更新状态失败",
  );
}

export async function triggerSystemUpdate(): Promise<{ status: string; target_version?: string }> {
  return unwrapResponse<{ status: string; target_version?: string }>(
    await adminFetch("/api/v1/admin/system/update", { method: "POST" }),
    "触发服务端更新失败",
  );
}

export async function fetchProbesOverview(
  range: ProbeOverviewRange,
): Promise<ProbesOverviewResponse> {
  const params = new URLSearchParams({ range });
  return unwrapResponse<ProbesOverviewResponse>(
    await adminFetch(`/api/v1/admin/probes/overview?${params.toString()}`),
    "加载探测总览失败",
  );
}

export async function fetchAgentUpdateInfo(nodeID: string): Promise<AgentUpdateInfo> {
  return unwrapResponse<AgentUpdateInfo>(
    await adminFetch(`/api/v1/admin/nodes/${encodeURIComponent(nodeID)}/agent/update`),
    "获取 Agent 更新状态失败",
  );
}

export async function triggerAgentUpdate(
  nodeID: string,
): Promise<{ status: string; target_version?: string }> {
  return unwrapResponse<{ status: string; target_version?: string }>(
    await adminFetch(`/api/v1/admin/nodes/${encodeURIComponent(nodeID)}/agent/update`, {
      method: "POST",
    }),
    "下发 Agent 更新失败",
  );
}

// --- Alerts & AI Tests ---

export async function testNotifyChannelDraft(channel: NotifyChannel): Promise<ChannelTestResult> {
  const resp = await adminFetch("/api/v1/admin/alerts/test", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ channel }),
  });
  return unwrapResponse<ChannelTestResult>(resp, "测试发送失败");
}

export async function previewAlertRule(
  rule: AlertRule,
): Promise<{ results: AlertRulePreviewItem[] }> {
  const resp = await adminFetch("/api/v1/admin/alerts/rules/preview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(rule),
  });
  return unwrapResponse<{ results: AlertRulePreviewItem[] }>(resp, "模拟评估失败");
}

export async function testAIProvider(
  provider: string,
  config: AIProviderConfig | null,
  signal?: AbortSignal,
): Promise<{ status: string }> {
  const resp = await adminFetch("/api/v1/admin/ai/test", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ provider, config }),
    signal,
  });
  return unwrapResponse<{ status: string }>(resp, "测试 Provider 失败");
}

export async function fetchAIModels(
  provider: string,
  config: AIProviderConfig | null,
  signal?: AbortSignal,
): Promise<{ models: string[] }> {
  const resp = await adminFetch("/api/v1/admin/ai/models", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ provider, config }),
    signal,
  });
  return unwrapResponse<{ models: string[] }>(resp, "获取模型列表失败");
}
