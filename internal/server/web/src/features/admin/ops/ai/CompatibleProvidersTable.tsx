import { useMemo } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { DataTable } from "@/components/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { EditorialSectionGrid, bi } from "../ops-shared";
import { AIProviderStatusBadge } from "./OpenAICard";
import type { AIProviderDraft } from "./ai-model";

export interface CompatibleProvidersTableProps {
  providers: AIProviderDraft[];
  disabled: boolean;
  onAdd: () => void;
  onEdit: (provider: AIProviderDraft) => void;
  onDelete: (id: string) => void;
}

export function CompatibleProvidersTable({
  providers,
  disabled,
  onAdd,
  onEdit,
  onDelete,
}: CompatibleProvidersTableProps) {
  const { locale, t } = useI18n();

  const columns = useMemo<ColumnDef<AIProviderDraft>[]>(
    () => [
      {
        id: "name",
        accessorFn: (item) => `${item.name} ${item.baseURL} ${item.model}`,
        header: t("admin.ai.providerName"),
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onEdit(item)}
                  className="truncate text-left text-sm font-medium text-foreground hover:underline"
                >
                  {item.name}
                </button>
                {item.allowPrivateBaseURL ? (
                  <Badge variant="outline" className="text-[10px]">
                    LAN
                  </Badge>
                ) : null}
              </div>
              <span
                className="block max-w-[260px] truncate font-mono text-[11px] text-muted-foreground"
                title={item.baseURL || undefined}
              >
                {item.baseURL || "--"}
              </span>
            </div>
          );
        },
      },
      {
        accessorKey: "model",
        header: t("admin.ai.model"),
        cell: ({ row }) => (
          <span className="font-mono text-xs text-foreground">{row.original.model || "--"}</span>
        ),
      },
      {
        id: "status",
        header: t("common.status"),
        enableSorting: false,
        cell: ({ row }) => <AIProviderStatusBadge status={row.original.status} locale={locale} />,
      },
      {
        id: "actions",
        header: () => <span className="sr-only">{t("common.actions")}</span>,
        enableSorting: false,
        cell: ({ row }) => (
          <div className="flex items-center justify-end gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              disabled={disabled}
              aria-label={t("common.edit")}
              onClick={() => onEdit(row.original)}
            >
              <Pencil className="size-3.5" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              disabled={disabled}
              aria-label={t("common.delete")}
              className="text-muted-foreground hover:text-destructive"
              onClick={() => onDelete(row.original.id)}
            >
              <Trash2 className="size-3.5" />
            </Button>
          </div>
        ),
      },
    ],
    [disabled, locale, onDelete, onEdit, t],
  );

  return (
    <EditorialSectionGrid
      title={t("admin.ai.compatSection")}
      description={bi(
        locale,
        "接入 DeepSeek、OpenRouter、自建 vLLM / Ollama 等 OpenAI 兼容服务商。",
        "Connect DeepSeek, OpenRouter, or self-hosted vLLM / Ollama compatible endpoints.",
      )}
      card={false}
    >
      <DataTable
        columns={columns}
        data={providers}
        getRowId={(item) => item.id}
        enablePagination={false}
        searchPlaceholder={bi(
          locale,
          "搜索服务商名称、Base URL 或模型…",
          "Search provider name, URL, or model…",
        )}
        toolbarActions={
          <Button type="button" size="sm" disabled={disabled} onClick={onAdd}>
            <Plus className="size-3.5" />
            <span>{t("admin.ai.addProvider")}</span>
          </Button>
        }
        emptyTitle={bi(locale, "尚未添加兼容服务商", "No OpenAI-compatible providers")}
        emptyDescription={bi(
          locale,
          "添加兼容接口后可在「默认指令 Provider」中切换使用。",
          "Add an OpenAI-compatible profile to route AI commands through custom providers.",
        )}
        emptyAction={
          <Button type="button" size="sm" disabled={disabled} onClick={onAdd}>
            <Plus className="size-3.5" />
            <span>{t("admin.ai.addProvider")}</span>
          </Button>
        }
      />
    </EditorialSectionGrid>
  );
}
