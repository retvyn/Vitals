import type {
  AIProviderConfig,
  AdminPage,
  AgentUpdateInfo,
  ConfigImportResponse,
  GroupMove,
  GroupNode,
  NodeDeleteResponse,
  NodeProfilePayload,
  NodeView,
  SettingsUpdate,
  SettingsView,
  SystemUpdateInfo,
  TestCatalogItem,
} from "@/lib/types";

export type AdminNavigateFn = (page: AdminPage, section?: string | null) => void;

export interface DashboardPageProps {
  settings: SettingsView | null;
  nodes: NodeView[];
  nodesLoaded: boolean;
  onNavigate: AdminNavigateFn;
  onSelectNode: (nodeId: string) => void;
}

export interface ServersPageProps {
  settings: SettingsView | null;
  nodes: NodeView[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onSaveNode: (nodeID: string, payload: NodeProfilePayload) => Promise<void>;
  onDeleteNode: (nodeID: string) => Promise<NodeDeleteResponse>;
  onSaveSettings: (payload: SettingsUpdate) => Promise<SettingsView>;
  onCheckAgentUpdate: (nodeID: string) => Promise<AgentUpdateInfo>;
  onTriggerAgentUpdate: (nodeID: string) => Promise<{ status: string; target_version?: string }>;
  onDirtyChange: (dirty: boolean) => void;
  onNavigate: AdminNavigateFn;
}

export interface GroupsPageProps {
  groupTree: GroupNode[];
  nodes: NodeView[];
  saving: boolean;
  onSave: (groupTree: GroupNode[], groupMoves?: GroupMove[]) => Promise<SettingsView>;
  onDirtyChange: (dirty: boolean) => void;
}

export interface ProbesPageProps {
  testCatalog: TestCatalogItem[];
  groupTree: GroupNode[];
  nodes: NodeView[];
  saving: boolean;
  onSave: (testCatalog: TestCatalogItem[]) => Promise<SettingsView>;
  onDirtyChange: (dirty: boolean) => void;
}

export interface SettingsPageProps {
  settings: SettingsView | null;
  section: string | null;
  saving?: boolean;
  systemUpdateInfo: SystemUpdateInfo | null;
  refreshingSystemUpdate: boolean;
  startingSystemUpdate: boolean;
  onSave: (payload: SettingsUpdate) => Promise<SettingsView>;
  onExport: () => Promise<void>;
  onImport: (payload: Record<string, unknown>) => Promise<ConfigImportResponse>;
  onRefreshSystemUpdate: () => Promise<void>;
  onTriggerSystemUpdate: () => Promise<void>;
  onRequestSectionChange: (section: string) => void;
  onValidationErrorSectionsChange: (sections: readonly string[]) => void;
  onDirtyChange: (dirty: boolean) => void;
  onNavigate: AdminNavigateFn;
}

export interface AlertsPageProps {
  settings: SettingsView | null;
  nodes: NodeView[];
  section: string | null;
  saving: boolean;
  onSave: (payload: SettingsUpdate) => Promise<SettingsView>;
  onRequestSectionChange: (section: string) => void;
  onValidationErrorSectionsChange: (sections: readonly string[]) => void;
  onDirtyChange: (dirty: boolean) => void;
}

export interface AIPageProps {
  settings: SettingsView | null;
  saving: boolean;
  onSave: (payload: SettingsUpdate) => Promise<SettingsView>;
  onTestProvider: (
    provider: string,
    config: AIProviderConfig | null,
    signal?: AbortSignal
  ) => Promise<void>;
  onFetchModels: (
    provider: string,
    config: AIProviderConfig | null,
    signal?: AbortSignal
  ) => Promise<string[]>;
  onDirtyChange: (dirty: boolean) => void;
}

export interface LogsPageProps {
  initialLevel?: "all" | "info" | "warning" | "error" | "debug" | "silent";
}
