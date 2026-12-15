import type {
  AgentUpdateMode,
  BootPublicSettings,
  GroupMove,
  GroupNode,
  ProbeType,
  TestSelection,
  TrafficLimitType,
} from "./types-telemetry.ts";

export type AdminPage =
  | "dashboard"
  | "servers"
  | "groups"
  | "probes"
  | "settings"
  | "alerts"
  | "ai"
  | "logs";

export interface ApiErrorPayload {
  error?: string;
}

export interface LoginResponse {
  expires_at: number;
}

export type OAuthLoginProviderType = "oauth2" | "oidc";

export interface OAuthLoginProvider {
  id: string;
  display_name: string;
  type: OAuthLoginProviderType;
}

export interface LoginConfigResponse {
  turnstile_enabled?: boolean;
  turnstile_site_key?: string;
  password_login_enabled?: boolean;
  oauth_providers?: OAuthLoginProvider[];
  public_url?: string;
}

export interface OAuth2ProviderSettings {
  enabled?: boolean;
  display_name?: string;
  client_id?: string;
  client_secret?: string;
  scopes?: string[];
  allowed_logins?: string[];
  allowed_emails?: string[];
  allowed_email_domains?: string[];
  require_verified_email?: boolean;
}

export interface OIDCProviderSettings {
  enabled?: boolean;
  display_name?: string;
  issuer_url?: string;
  client_id?: string;
  client_secret?: string;
  scopes?: string[];
  allowed_subjects?: string[];
  allowed_emails?: string[];
  allowed_email_domains?: string[];
  require_email_verified?: boolean;
}

export interface AdminAuthSettings {
  password_login_enabled?: boolean;
  github?: OAuth2ProviderSettings;
  oidc?: OIDCProviderSettings;
}

export type AlertScopeMode = "all" | "include";

export interface AlertScope {
  mode?: AlertScopeMode;
  nodes?: string[];
  groups?: string[];
  exclude?: string[];
}

export interface TestCatalogItem {
  id?: string;
  name: string;
  type: ProbeType;
  host: string;
  port?: number;
  interval_sec?: number;
  scope?: AlertScope;
}

export interface AIProviderConfig {
  api_key?: string;
  api_key_set?: boolean;
  base_url?: string;
  model?: string;
  allow_private_base_url?: boolean;
}

export interface AIProviderProfile extends AIProviderConfig {
  id?: string;
  name?: string;
}

export interface AISettings {
  command_provider?: string;
  prompt?: string;
  openai?: AIProviderConfig;
  openai_compatibles?: AIProviderProfile[];
}

export type NotifyChannelType =
  | "telegram"
  | "feishu"
  | "bark"
  | "slack"
  | "dingtalk"
  | "wecom"
  | "email";

export interface ChannelTestResult {
  at: number;
  ok: boolean;
  error?: string;
  latency_ms?: number;
}

export interface NotifyChannel {
  id?: string;
  type?: NotifyChannelType;
  name?: string;
  enabled?: boolean;
  config?: Record<string, string>;
  secrets?: Record<string, string>;
  secrets_set?: Record<string, boolean>;
  secrets_clear?: string[];
  last_test?: ChannelTestResult | null;
}

export type AlertMetric =
  | "offline"
  | "cpu"
  | "load1"
  | "load5"
  | "load15"
  | "memory"
  | "disk"
  | "gpu"
  | "gpu_temp"
  | "net_in"
  | "net_out"
  | "tcp_conn"
  | "process_count"
  | "probe_latency"
  | "probe_loss"
  | "expiry"
  | "traffic_quota";

export type AlertOp = "gt" | "lt";
export type AlertRepeat = "once" | "backoff";
export type AlertRulePreviewState = "pass" | "fail" | "unknown";

export interface AlertRule {
  id?: string;
  name?: string;
  enabled?: boolean;
  metric?: AlertMetric;
  op?: AlertOp;
  threshold?: number;
  duration_sec?: number;
  ratio?: number;
  scope?: AlertScope;
  channel_ids?: string[];
  notify_recover?: boolean;
  repeat?: AlertRepeat;
  probe_name?: string;
  lead_days?: number[];
}

export interface AlertRuleStatusView {
  firing: number;
}

export interface AlertRulePreviewItem {
  node_id: string;
  name: string;
  value: number;
  state: AlertRulePreviewState;
}

export interface SettingsView {
  admin_path: string;
  admin_user: string;
  turnstile_site_key?: string;
  turnstile_secret_key?: string;
  agent_endpoint?: string;
  agent_endpoint_suggestion?: string;
  public_url?: string;
  agent_token?: string;
  agent_token_set?: boolean;
  site_title?: string;
  site_icon?: string;
  site_background_image?: string;
  home_title?: string;
  home_subtitle?: string;
  locale?: string;
  region_group_enabled?: boolean;
  show_console_button?: boolean;
  alert_webhook?: string;
  alert_webhook_set?: boolean;
  alert_offline_sec?: number;
  alert_telegram_token?: string;
  alert_telegram_token_set?: boolean;
  alert_telegram_user_ids?: number[];
  notify_channels?: NotifyChannel[];
  alert_rules?: AlertRule[];
  alert_rule_status?: Record<string, AlertRuleStatusView>;
  login_fail_limit?: number;
  login_fail_window_sec?: number;
  login_lock_sec?: number;
  admin_auth?: AdminAuthSettings;
  ai_settings?: AISettings;
  version?: string;
  commit?: string;
  groups?: string[];
  group_tree?: GroupNode[];
  test_catalog?: TestCatalogItem[];
  resource_history_days?: number;
}

export interface SettingsUpdate {
  admin_path?: string;
  admin_user?: string;
  admin_pass?: string;
  turnstile_site_key?: string;
  turnstile_secret_key?: string;
  agent_token?: string;
  agent_endpoint?: string;
  public_url?: string;
  site_title?: string;
  site_icon?: string;
  site_background_image?: string;
  home_title?: string;
  home_subtitle?: string;
  locale?: string;
  region_group_enabled?: boolean;
  show_console_button?: boolean;
  alert_webhook?: string;
  alert_offline_sec?: number;
  alert_telegram_token?: string;
  alert_telegram_user_ids?: number[];
  notify_channels?: NotifyChannel[];
  alert_rules?: AlertRule[];
  login_fail_limit?: number;
  login_fail_window_sec?: number;
  login_lock_sec?: number;
  admin_auth?: AdminAuthSettings;
  ai_settings?: AISettings;
  groups?: string[];
  group_tree?: GroupNode[];
  group_moves?: GroupMove[];
  test_catalog?: TestCatalogItem[];
  resource_history_days?: number;
}

export interface ConfigImportResponse {
  settings?: SettingsView;
}

export type AdminLogLevel = "all" | "info" | "warning" | "error" | "debug" | "silent";

export interface AdminLogEntry {
  id: number;
  timestamp: number;
  time: string;
  level: Exclude<AdminLogLevel, "all">;
  source: string;
  message: string;
}

export interface AdminLogsResponse {
  entries: AdminLogEntry[];
  levels: AdminLogLevel[];
  limit: number;
}

export interface NodeDeleteResponse {
  status: string;
  history_error?: string;
}

export interface AdminBootPayload {
  settings?: BootPublicSettings | null;
  base_path?: string;
}

export type SystemUpdateMode = AgentUpdateMode | "docker-managed";

export interface SystemUpdateInfo {
  current_version: string;
  latest_version?: string;
  available: boolean;
  updating: boolean;
  supported: boolean;
  mode: SystemUpdateMode;
  message?: string;
  html_url?: string;
  published_at?: string;
  last_checked_at?: number;
  last_started_at?: number;
  last_finished_at?: number;
}

export interface AgentUpdateInfo {
  current_version: string;
  latest_version?: string;
  available: boolean;
  supported: boolean;
  mode: AgentUpdateMode;
  message?: string;
  html_url?: string;
  published_at?: string;
}

export interface SystemStatusMem {
  alloc?: number;
  sys?: number;
  heap_inuse?: number;
}

export interface SystemStatusProcess {
  cpu_percent?: number;
  rss?: number;
}

export interface SystemStatusHost {
  load1?: number;
  cpu_percent?: number;
  mem_used_percent?: number;
}

export interface SystemStatusWSClients {
  admin?: number;
  public?: number;
}

export interface SystemStatusDataDir {
  state_bytes?: number;
  tsdb_bytes?: number;
  free_bytes?: number;
}

export interface SystemStatusAlerts {
  firing?: number;
  nodes?: number;
}

export interface SystemStatusView {
  version?: string;
  commit?: string;
  go_version?: string;
  started_at?: number;
  uptime_sec?: number;
  goroutines?: number;
  mem?: SystemStatusMem;
  process?: SystemStatusProcess;
  host?: SystemStatusHost;
  ws_clients?: SystemStatusWSClients;
  data_dir?: SystemStatusDataDir;
  alerts?: SystemStatusAlerts;
}

export interface ProbeTargetOverview {
  name?: string;
  type?: ProbeType;
  host?: string;
  port?: number;
  nodes?: number;
  samples?: number;
  availability_pct?: number;
  avg_latency_ms?: number | null;
  p95_latency_ms?: number | null;
  avg_loss_pct?: number | null;
}

export interface ProbeNodeOverview {
  node_id: string;
  targets: number;
  samples: number;
  availability_pct: number;
  avg_latency_ms?: number | null;
  p95_latency_ms?: number | null;
  avg_loss_pct?: number | null;
}

export type ProbeOverviewRange = "1h" | "24h";
export type ProbeOverviewRangeKey = ProbeOverviewRange | "7d";

export interface ProbesOverviewResponse {
  range_key: ProbeOverviewRangeKey;
  from: number;
  to: number;
  targets: ProbeTargetOverview[];
  nodes?: ProbeNodeOverview[];
}

export interface NodeProfilePayload {
  alias?: string;
  group?: string;
  tags?: string[];
  groups?: string[];
  region?: string;
  hide_from_cr?: boolean;
  hide_from_all?: boolean;
  virtualization?: string;
  disk_type?: string;
  disk_check_interval_sec?: number;
  net_speed_mbps?: number;
  expire_at?: number;
  auto_renew?: boolean;
  renew_interval_sec?: number;
  test_interval_sec?: number;
  test_selections?: TestSelection[];
  alert_enabled?: boolean;
  traffic_limit_bytes?: number;
  traffic_limit_type?: TrafficLimitType | "";
  traffic_reset_day?: number;
}
