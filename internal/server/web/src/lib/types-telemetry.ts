export type Locale = "zh-CN" | "en-US";
export type ThemeMode = "auto" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

export type ProbeType = "icmp" | "tcp";
export type NetworkTestStatus = "ok" | "error" | "timeout";

export interface GroupNode {
  name: string;
  children?: GroupNode[];
}

export interface GroupMove {
  from: string;
  to: string;
}

export interface GroupSelection {
  group: string;
  tag: string;
}

export interface NetworkTestResult {
  name: string;
  type: ProbeType;
  host: string;
  port?: number;
  latency_ms?: number | null;
  packet_loss: number;
  status: NetworkTestStatus;
  error?: string;
  checked_at: number;
}

export interface CPUInfo {
  usage_percent: number;
  load1: number;
  load5: number;
  load15: number;
  model?: string;
  cores?: number;
}

export interface MemInfo {
  total: number;
  used: number;
  free: number;
  used_percent: number;
}

export interface DiskPartition {
  device: string;
  mountpoint: string;
  fstype: string;
  total: number;
  used: number;
  free: number;
  used_percent: number;
}

export interface DiskDeviceView {
  name: string;
  model?: string;
  type?: string;
  system?: boolean;
  total?: number;
  used?: number;
  free?: number;
  used_percent?: number;
  power_on_hours?: number;
  read_bytes?: number;
  write_bytes?: number;
  read_bytes_per_sec?: number;
  write_bytes_per_sec?: number;
}

export interface DiskIO {
  read_bytes: number;
  write_bytes: number;
  read_bytes_per_sec: number;
  write_bytes_per_sec: number;
}

export interface NetworkIO {
  bytes_sent: number;
  bytes_recv: number;
  tx_bytes_per_sec: number;
  rx_bytes_per_sec: number;
}

export interface GPUInfo {
  index: number;
  id?: string;
  name?: string;
  vendor?: string;
  driver_version?: string;
  driver_date?: string;
  directx_version?: string;
  utilization_percent: number;
  engine_3d_percent?: number;
  engine_copy_percent?: number;
  engine_video_encode_percent?: number;
  engine_video_decode_percent?: number;
  memory_total: number;
  memory_used: number;
  memory_free: number;
  memory_used_percent: number;
  shared_memory_total?: number;
  shared_memory_used?: number;
  temperature_c?: number;
  power_w?: number;
}

export interface NodeStats {
  node_id: string;
  node_name: string;
  hostname: string;
  public_ipv4?: string;
  public_ipv6?: string;
  os?: string;
  arch?: string;
  virtualization?: string;
  static_info?: boolean;
  static_updated_at?: number;
  deploy_mode?: string;
  agent_version?: string;
  agent_update_disabled?: boolean;
  agent_update_insecure?: boolean;
  agent_remote_update?: boolean;
  uptime_sec: number;
  timestamp: number;
  net_speed_mbps?: number;
  cpu: CPUInfo;
  memory: MemInfo;
  disk: DiskPartition[];
  disk_type?: string;
  disk_io: DiskIO;
  disk_details?: DiskDeviceView[];
  disk_details_collected?: boolean;
  disk_details_updated_at?: number;
  network: NetworkIO;
  gpu?: GPUInfo[];
  gpu_collected?: boolean;
  process_count?: number;
  tcp_conns?: number;
  udp_conns?: number;
  network_tests_changed?: boolean;
  network_tests?: NetworkTestResult[];
}

export interface TestSelection {
  test_id: string;
  interval_sec?: number;
}

export type NodeStatus = "online" | "offline" | "waiting_registration";
export type TrafficLimitType = "sum" | "max" | "up" | "down";
export type AgentUpdateMode = "binary" | "windows" | "docker";
export type AgentUpdateState = "pending" | "updating" | "restarting" | "succeeded" | "failed";

export interface NodeView {
  stats: NodeStats;
  last_seen: number;
  first_seen?: number;
  status: NodeStatus;
  server_id?: string;
  alert_enabled: boolean;
  alias?: string;
  group?: string;
  tags?: string[];
  groups?: string[];
  region?: string;
  virtualization?: string;
  disk_type?: string;
  disk_check_interval_sec?: number;
  net_speed_mbps?: number;
  expire_at?: number;
  auto_renew?: boolean;
  renew_interval_sec?: number;
  traffic_limit_bytes?: number;
  traffic_limit_type?: TrafficLimitType;
  traffic_reset_day?: number;
  traffic_used_bytes?: number;
  traffic_cycle_start?: number;
  scoped_test_ids?: string[];
  hidden_from_cr?: boolean;
  hidden_from_all?: boolean;
  hidden_disks?: string[];
  test_interval_sec?: number;
  test_selections?: TestSelection[];
  agent_update_supported: boolean;
  agent_update_mode?: AgentUpdateMode;
  agent_update_state?: AgentUpdateState;
  agent_update_target_version?: string;
  agent_update_message?: string;
}

export interface PublicSettings {
  site_title?: string;
  site_icon?: string;
  site_background_image?: string;
  home_title?: string;
  home_subtitle?: string;
  locale?: string;
  region_group_enabled?: boolean;
  show_console_button?: boolean;
  console_path?: string;
}

export interface BootPublicSettings extends PublicSettings {
  version?: string;
  commit?: string;
}

export type PublicHistoryRangeKey = "1h" | "6h" | "24h" | "7d";

export interface TestHistoryEntry {
  latency: Array<number | null>;
  loss: Array<number | null>;
  times: number[];
  last_at: number;
  min_interval_sec?: number;
  avg_interval_sec?: number;
}

export interface PublicNodeHistoryResponse {
  node_id: string;
  range_key: string;
  from: number;
  to: number;
  tests: Record<string, TestHistoryEntry>;
}

export interface PublicFleetSummary {
  total: number;
  online: number;
  offline: number;
  region_count: number;
  tx_bytes_per_sec: number;
  rx_bytes_per_sec: number;
  bytes_sent: number;
  bytes_recv: number;
  total_cores: number;
  avg_cpu_percent?: number | null;
  mem_used_bytes: number;
  mem_total_bytes: number;
  mem_percent?: number | null;
  disk_used_bytes: number;
  disk_total_bytes: number;
  disk_percent?: number | null;
}

export type SnapshotType = "snapshot";

export interface Snapshot {
  type: SnapshotType;
  generated_at: number;
  nodes: NodeView[];
  fleet_summary?: PublicFleetSummary;
  groups?: string[];
  group_tree?: GroupNode[];
  settings?: PublicSettings;
}

export interface NodeDeltaPayload {
  type: "node_delta";
  generated_at?: number;
  node: NodeView;
}
