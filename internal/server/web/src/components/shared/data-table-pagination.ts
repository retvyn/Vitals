import type { PaginationState, SortingState } from "@tanstack/react-table";

export const DEFAULT_DATA_TABLE_PAGE_SIZE = 20;

export function normalizePageSize(
  pageSize: number | undefined,
  fallback = DEFAULT_DATA_TABLE_PAGE_SIZE
): number {
  if (typeof pageSize === "number" && Number.isFinite(pageSize) && pageSize >= 1) {
    return Math.trunc(pageSize);
  }
  return fallback;
}

export function computeMaxPageIndex(totalRows: number, pageSize: number): number {
  const safeSize = normalizePageSize(pageSize);
  if (!Number.isFinite(totalRows) || totalRows <= 0) return 0;
  return Math.max(0, Math.ceil(totalRows / safeSize) - 1);
}

export function clampPaginationState(
  pagination: PaginationState,
  totalRows: number,
  targetPageSize?: number
): PaginationState {
  const currentSize = normalizePageSize(pagination.pageSize);
  const nextSize = targetPageSize !== undefined ? normalizePageSize(targetPageSize) : currentSize;
  const maxPageIndex = computeMaxPageIndex(totalRows, nextSize);
  const rawIndex =
    nextSize !== currentSize
      ? Math.floor((Math.max(0, Math.trunc(pagination.pageIndex)) * currentSize) / nextSize)
      : Math.trunc(pagination.pageIndex);
  const nextIndex = Math.min(Math.max(0, Number.isFinite(rawIndex) ? rawIndex : 0), maxPageIndex);

  if (nextIndex === pagination.pageIndex && nextSize === pagination.pageSize) {
    return pagination;
  }
  return { pageIndex: nextIndex, pageSize: nextSize };
}

interface PaginationResetTokenInput {
  enablePagination: boolean;
  pageSize: number;
  globalFilter: string;
  sorting: SortingState;
  paginationResetKey?: string | number;
}

export function buildPaginationResetToken(input: PaginationResetTokenInput): string {
  const sortKey = input.sorting.map((s) => `${s.id}:${s.desc ? "1" : "0"}`).join(",");
  const externalKey =
    input.paginationResetKey !== undefined ? String(input.paginationResetKey) : "";
  return [
    input.enablePagination ? "1" : "0",
    String(normalizePageSize(input.pageSize)),
    input.globalFilter,
    sortKey,
    externalKey,
  ].join("\0");
}

export function resolveDataTablePaginationOptions(enablePagination: boolean): {
  autoResetPageIndex: false;
  manualPagination: boolean;
} {
  return {
    autoResetPageIndex: false,
    manualPagination: !enablePagination,
  };
}
