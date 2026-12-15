import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import type { Locale } from "@/lib/types";
import type { SocketStatus, SocketStatusDetail } from "@/lib/ws";
import {
  DEFAULT_GROUP,
  type PublicStatusFilter,
} from "./public-helpers";

export interface FleetEmptyProps {
  hasSnapshot: boolean;
  totalVisibleNodes: number;
  selectedGroup: string;
  statusFilter: PublicStatusFilter;
  searchQuery: string;
  socketStatus: SocketStatus;
  statusDetail: SocketStatusDetail;
  onReconnect: () => void;
  onResetFilters: () => void;
  onResetGroup: () => void;
  onResetStatus: () => void;
}

export interface ResolvedEmptyMeta {
  kind: "error" | "waiting" | "search" | "no_offline" | "empty_group";
  title: string;
  description: string;
}

export function resolveFleetEmptyMeta(
  props: Pick<
    FleetEmptyProps,
    | "hasSnapshot"
    | "totalVisibleNodes"
    | "selectedGroup"
    | "statusFilter"
    | "searchQuery"
    | "socketStatus"
    | "statusDetail"
  >,
  locale: Locale,
): ResolvedEmptyMeta {
  const isConnectionError =
    !props.hasSnapshot &&
    (props.socketStatus === "closed" || Boolean(props.statusDetail.reconnectFailed));

  if (isConnectionError) {
    return {
      kind: "error",
      title: locale === "en-US" ? "Unable to reach monitoring server" : "无法连接到监控服务端",
      description:
        locale === "en-US"
          ? "Check backend availability and retry connecting."
          : "请确认服务端运行状态后重试连接。",
    };
  }
  if (props.totalVisibleNodes === 0) {
    return {
      kind: "waiting",
      title: locale === "en-US" ? "Waiting for nodes to report" : "等待节点上报数据",
      description:
        locale === "en-US"
          ? "No public nodes have reported yet. Deploy an Agent in the Admin Console."
          : "暂无公开节点上报数据，可在管理后台部署并接入 Agent。",
    };
  }
  if (props.searchQuery.trim()) {
    return {
      kind: "search",
      title: locale === "en-US" ? "No matching hosts" : "没有找到匹配的节点",
      description:
        locale === "en-US"
          ? `No nodes match "${props.searchQuery.trim()}".`
          : `没有节点匹配「${props.searchQuery.trim()}」。`,
    };
  }
  if (props.statusFilter === "offline") {
    return {
      kind: "no_offline",
      title: locale === "en-US" ? "No offline nodes" : "当前没有离线节点",
      description:
        locale === "en-US"
          ? "All hosts in this scope are online."
          : "当前分组下的所有节点均运行正常。",
    };
  }
  if (props.selectedGroup !== DEFAULT_GROUP) {
    return {
      kind: "empty_group",
      title: locale === "en-US" ? "No nodes in this group" : "当前分组暂无节点",
      description:
        locale === "en-US"
          ? "No hosts match the selected group or region."
          : "当前选中的分组或地区下暂无节点。",
    };
  }
  return {
    kind: "waiting",
    title: locale === "en-US" ? "No hosts available" : "暂无节点数据",
    description:
      locale === "en-US"
        ? "Adjust filters or wait for telemetry frames to arrive."
        : "请调整筛选条件或等待节点上报。",
  };
}

export function FleetEmptyActions({
  meta,
  onReconnect,
  onResetFilters,
  onResetGroup,
  onResetStatus,
}: {
  meta: ResolvedEmptyMeta;
  onReconnect: () => void;
  onResetFilters: () => void;
  onResetGroup: () => void;
  onResetStatus: () => void;
}) {
  const { locale, t } = useI18n();

  if (meta.kind === "error") {
    return (
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button size="sm" variant="default" onClick={onReconnect}>
          <RefreshCw className="size-3.5" />
          <span>{locale === "en-US" ? "Retry" : "立即重试"}</span>
        </Button>
      </div>
    );
  }
  if (meta.kind === "waiting") {
    return (
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button size="sm" variant="outline" onClick={onReconnect}>
          <RefreshCw className="size-3.5" />
          <span>{t("common.refresh")}</span>
        </Button>
      </div>
    );
  }
  if (meta.kind === "search") {
    return (
      <Button size="sm" variant="outline" onClick={onResetFilters}>
        {t("public.card.clearFilters")}
      </Button>
    );
  }
  if (meta.kind === "no_offline") {
    return (
      <Button size="sm" variant="outline" onClick={onResetStatus}>
        {locale === "en-US" ? "Show All" : "查看全部"}
      </Button>
    );
  }
  return (
    <Button size="sm" variant="outline" onClick={onResetGroup}>
      {locale === "en-US" ? "Back to All" : "返回全部"}
    </Button>
  );
}

export function FleetEmptyState(props: FleetEmptyProps) {
  const { locale } = useI18n();
  const meta = resolveFleetEmptyMeta(props, locale);

  return (
    <div className="geist-card flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
      <div className="max-w-md space-y-1.5">
        <h2 className="text-[18px] font-[450] tracking-[-0.025em] text-foreground">
          {meta.title}
        </h2>
        <p className="text-[13px] leading-[1.5] text-muted-foreground">{meta.description}</p>
      </div>
      <div className="pt-2">
        <FleetEmptyActions
          meta={meta}
          onReconnect={props.onReconnect}
          onResetFilters={props.onResetFilters}
          onResetGroup={props.onResetGroup}
          onResetStatus={props.onResetStatus}
        />
      </div>
    </div>
  );
}
