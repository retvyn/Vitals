import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type PaginationState,
  type RowSelectionState,
  type SortingState,
  type VisibilityState,
} from "@tanstack/react-table";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  buildPaginationResetToken,
  clampPaginationState,
  DEFAULT_DATA_TABLE_PAGE_SIZE,
  normalizePageSize,
  resolveDataTablePaginationOptions,
} from "./data-table-pagination.ts";
import { shouldIgnoreRowActivation } from "./data-table-interaction.ts";
import {
  computeTableScrollEdges,
  reconcileColumnVisibilityOverrides,
  resolveResponsiveColumnVisibility,
  resolveTierMinWidth,
  useTableViewportTier,
  type DataTableColumnMeta,
  type HorizontalScrollEdges,
  type ResponsiveColumnSpec,
  type TableResponsiveTier,
  type TableStickySide,
} from "./data-table-responsive.ts";

const SELECT_COLUMN_WIDTH_PX = 36;

function getColumnMeta<TData, TValue>(
  columnDef: ColumnDef<TData, TValue>
): DataTableColumnMeta | undefined {
  return columnDef.meta as DataTableColumnMeta | undefined;
}

function extractColumnId<TData, TValue>(columnDef: ColumnDef<TData, TValue>): string | undefined {
  if (typeof columnDef.id === "string" && columnDef.id.length > 0) return columnDef.id;
  if (
    "accessorKey" in columnDef &&
    typeof columnDef.accessorKey === "string" &&
    columnDef.accessorKey.length > 0
  ) {
    return columnDef.accessorKey.replace(/\./g, "_");
  }
  return undefined;
}

interface DataTableProps<TData, TValue = unknown> {
  columns: ColumnDef<TData, TValue>[];
  data: TData[];
  loading?: boolean;
  skeletonRows?: number;
  searchPlaceholder?: string;
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  showSearch?: boolean;
  filterSlot?: ReactNode;
  toolbarActions?: ReactNode;
  enableSorting?: boolean;
  enableColumnVisibility?: boolean;
  enablePagination?: boolean;
  pageSize?: number;
  paginationResetKey?: string | number;
  enableRowSelection?: boolean;
  onSelectedRowsChange?: (rows: TData[]) => void;
  onRowClick?: (row: TData) => void;
  getRowId?: (row: TData, index: number) => string;
  emptyTitle?: ReactNode;
  emptyDescription?: ReactNode;
  emptyAction?: ReactNode;
  tableMeta?: Record<string, unknown>;
  centerColumns?: boolean;
  className?: string;
}

export function DataTable<TData, TValue = unknown>({
  columns,
  data,
  loading = false,
  skeletonRows = 6,
  searchPlaceholder,
  searchValue,
  onSearchChange,
  showSearch = true,
  filterSlot,
  toolbarActions,
  enableSorting = true,
  enableColumnVisibility = false,
  enablePagination = true,
  pageSize = DEFAULT_DATA_TABLE_PAGE_SIZE,
  paginationResetKey,
  enableRowSelection = false,
  onSelectedRowsChange,
  onRowClick,
  getRowId,
  emptyTitle,
  emptyDescription,
  emptyAction,
  tableMeta,
  centerColumns = false,
  className,
}: DataTableProps<TData, TValue>) {
  const { t } = useI18n();
  const safePageSize = normalizePageSize(pageSize);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [internalFilter, setInternalFilter] = useState("");
  const [visibilityOverrides, setVisibilityOverrides] = useState<VisibilityState>({});
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const tableContainerRef = useRef<HTMLDivElement | null>(null);
  const [scrollEdges, setScrollEdges] = useState<HorizontalScrollEdges>({
    left: false,
    right: false,
  });

  const isControlledSearch = searchValue !== undefined;
  const globalFilter = isControlledSearch ? searchValue : internalFilter;
  const filteringEnabled = showSearch || Boolean(globalFilter);

  const resetToken = buildPaginationResetToken({
    enablePagination,
    pageSize: safePageSize,
    globalFilter,
    sorting,
    paginationResetKey,
  });

  const [paginationState, setPaginationState] = useState<{
    token: string;
    pageIndex: number;
    pageSize: number;
  }>(() => ({
    token: resetToken,
    pageIndex: 0,
    pageSize: safePageSize,
  }));

  const rawPagination: PaginationState =
    paginationState.token === resetToken
      ? { pageIndex: paginationState.pageIndex, pageSize: safePageSize }
      : { pageIndex: 0, pageSize: safePageSize };

  const pagination: PaginationState =
    enablePagination && !loading && !globalFilter
      ? clampPaginationState(rawPagination, data.length, safePageSize)
      : rawPagination;

  const hasStickyLeftColumn = useMemo(
    () => columns.some((col) => getColumnMeta(col)?.sticky === "left"),
    [columns]
  );
  const hasStickyColumns = useMemo(
    () => columns.some((col) => Boolean(getColumnMeta(col)?.sticky)),
    [columns]
  );
  const hasResponsiveColumns = useMemo(
    () => columns.some((col) => (getColumnMeta(col)?.minWidth ?? 0) > 0),
    [columns]
  );

  const effectiveColumns = useMemo<ColumnDef<TData, TValue>[]>(() => {
    if (!enableRowSelection) return columns;
    const selectMeta: DataTableColumnMeta | undefined = hasStickyLeftColumn
      ? {
          sticky: "left",
          stickyOffset: "0px",
          cellClassName: "w-9 min-w-9 max-w-9 text-center [&:has([role=checkbox])]:px-0",
        }
      : undefined;
    const selectCol: ColumnDef<TData, TValue> = {
      id: "__select",
      enableSorting: false,
      enableHiding: false,
      meta: selectMeta,
      header: ({ table }) => {
        const checkbox = (
          <Checkbox
            aria-label="Select all"
            className={hasStickyLeftColumn ? "after:-inset-x-2.5" : undefined}
            checked={
              table.getIsAllPageRowsSelected() ||
              (table.getIsSomePageRowsSelected() && "indeterminate")
            }
            onCheckedChange={(checked) => table.toggleAllPageRowsSelected(Boolean(checked))}
          />
        );
        return hasStickyLeftColumn ? (
          <div className="flex items-center justify-center">{checkbox}</div>
        ) : (
          checkbox
        );
      },
      cell: ({ row }) => {
        const checkbox = (
          <Checkbox
            aria-label="Select row"
            className={hasStickyLeftColumn ? "after:-inset-x-2.5" : undefined}
            checked={row.getIsSelected()}
            onClick={(e) => e.stopPropagation()}
            onCheckedChange={(checked) => row.toggleSelected(Boolean(checked))}
          />
        );
        return hasStickyLeftColumn ? (
          <div className="flex items-center justify-center">{checkbox}</div>
        ) : (
          checkbox
        );
      },
    };
    return [selectCol, ...columns];
  }, [columns, enableRowSelection, hasStickyLeftColumn]);

  const viewportTier: TableResponsiveTier = useTableViewportTier(hasResponsiveColumns);
  const viewportWidth = resolveTierMinWidth(viewportTier);

  const responsiveSpecs = useMemo<ResponsiveColumnSpec[]>(() => {
    const specs: ResponsiveColumnSpec[] = [];
    for (const col of effectiveColumns) {
      const id = extractColumnId(col);
      if (!id) continue;
      const meta = getColumnMeta(col);
      specs.push({
        id,
        minWidth: meta?.minWidth,
        enableHiding: col.enableHiding,
      });
    }
    return specs;
  }, [effectiveColumns]);

  const columnVisibility = useMemo(
    () => resolveResponsiveColumnVisibility(responsiveSpecs, viewportWidth, visibilityOverrides),
    [responsiveSpecs, viewportWidth, visibilityOverrides]
  );

  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data,
    columns: effectiveColumns,
    meta: tableMeta,
    getRowId,
    ...resolveDataTablePaginationOptions(enablePagination),
    state: {
      sorting,
      globalFilter,
      columnVisibility,
      rowSelection,
      pagination,
    },
    enableSorting,
    enableRowSelection,
    onSortingChange: setSorting,
    onGlobalFilterChange: (next) => {
      const value = typeof next === "function" ? next(globalFilter) : String(next ?? "");
      if (isControlledSearch) {
        onSearchChange?.(value);
      } else {
        setInternalFilter(value);
      }
    },
    onColumnVisibilityChange: (updater) => {
      setVisibilityOverrides((prev) => {
        const current = resolveResponsiveColumnVisibility(responsiveSpecs, viewportWidth, prev);
        const next = typeof updater === "function" ? updater(current) : updater;
        return reconcileColumnVisibilityOverrides(responsiveSpecs, viewportWidth, next, prev);
      });
    },
    onRowSelectionChange: setRowSelection,
    onPaginationChange: (updater) => {
      setPaginationState((prev) => {
        const current: PaginationState =
          prev.token === resetToken
            ? { pageIndex: prev.pageIndex, pageSize: safePageSize }
            : { pageIndex: 0, pageSize: safePageSize };
        const next = typeof updater === "function" ? updater(current) : updater;
        return { token: resetToken, pageIndex: next.pageIndex, pageSize: next.pageSize };
      });
    },
    getCoreRowModel: getCoreRowModel(),
    ...(enableSorting ? { getSortedRowModel: getSortedRowModel() } : {}),
    ...(filteringEnabled ? { getFilteredRowModel: getFilteredRowModel() } : {}),
    ...(enablePagination ? { getPaginationRowModel: getPaginationRowModel() } : {}),
  });

  const totalFiltered = filteringEnabled ? table.getFilteredRowModel().rows.length : data.length;

  useEffect(() => {
    if (!enablePagination || loading || !globalFilter) return;
    const clamped = clampPaginationState(pagination, totalFiltered, safePageSize);
    if (clamped.pageIndex !== pagination.pageIndex || clamped.pageSize !== pagination.pageSize) {
      setPaginationState({
        token: resetToken,
        pageIndex: clamped.pageIndex,
        pageSize: clamped.pageSize,
      });
    }
  }, [
    enablePagination,
    loading,
    globalFilter,
    pagination,
    totalFiltered,
    safePageSize,
    resetToken,
  ]);

  const selectedRows = enableRowSelection ? table.getSelectedRowModel().rows : [];
  const selectedCount = selectedRows.length;
  const selectedIdsSignature = enableRowSelection ? selectedRows.map((r) => r.id).join("\0") : "";

  useEffect(() => {
    if (!enableRowSelection || !onSelectedRowsChange) return;
    onSelectedRowsChange(table.getSelectedRowModel().rows.map((r) => r.original));
  }, [enableRowSelection, onSelectedRowsChange, rowSelection, selectedIdsSignature, table]);

  const rows = table.getRowModel().rows;
  const visibleLeafColumns = table.getVisibleLeafColumns();
  const visibleColumnsCount = Math.max(1, visibleLeafColumns.length);
  const visibleColumnsSignature = visibleLeafColumns.map((col) => col.id).join("\0");
  const hideableColumns = table.getAllColumns().filter((col) => col.getCanHide());
  const visibleHideableCount = hideableColumns.filter((col) => col.getIsVisible()).length;
  const hasHiddenHideableColumns = visibleHideableCount < hideableColumns.length;
  const hasToolbar =
    showSearch || Boolean(filterSlot) || enableColumnVisibility || Boolean(toolbarActions);

  useEffect(() => {
    if (!hasStickyColumns) return;
    const el = tableContainerRef.current;
    if (!el) return;
    let disposed = false;

    const updateEdges = () => {
      if (disposed) return;
      const next = computeTableScrollEdges(el.scrollLeft, el.clientWidth, el.scrollWidth);
      setScrollEdges((prev) =>
        prev.left === next.left && prev.right === next.right ? prev : next
      );
    };

    const rafId = window.requestAnimationFrame(updateEdges);
    el.addEventListener("scroll", updateEdges, { passive: true });
    window.addEventListener("resize", updateEdges);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateEdges) : null;
    ro?.observe(el);
    const tableEl = el.querySelector("table");
    if (tableEl) ro?.observe(tableEl);

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      el.removeEventListener("scroll", updateEdges);
      window.removeEventListener("resize", updateEdges);
      ro?.disconnect();
    };
  }, [hasStickyColumns, visibleColumnsSignature, rows.length, loading]);

  let lastStickyLeftId: string | null = null;
  let firstStickyRightId: string | null = null;
  if (hasStickyColumns) {
    for (const col of visibleLeafColumns) {
      const side = getColumnMeta(col.columnDef)?.sticky;
      if (side === "left") lastStickyLeftId = col.id;
      if (side === "right" && firstStickyRightId === null) firstStickyRightId = col.id;
    }
  }

  const getCellPresentation = (
    columnId: string,
    columnDef: ColumnDef<TData, TValue>,
    variant: "head" | "body" | "skeleton"
  ): { className?: string; style?: CSSProperties } => {
    const meta = getColumnMeta(columnDef);
    const sticky: TableStickySide | undefined = meta?.sticky;
    if (!sticky) {
      return meta?.cellClassName ? { className: meta.cellClassName } : {};
    }
    const isLeftBoundary = sticky === "left" && columnId === lastStickyLeftId;
    const isRightBoundary = sticky === "right" && columnId === firstStickyRightId;
    const offset =
      meta?.stickyOffset ??
      (sticky === "left"
        ? enableRowSelection && columnId !== "__select" && hasStickyLeftColumn
          ? `${SELECT_COLUMN_WIDTH_PX}px`
          : "0px"
        : "0px");

    const style: CSSProperties = sticky === "left" ? { left: offset } : { right: offset };
    const bgClass =
      variant === "head"
        ? "bg-[color-mix(in_srgb,var(--background)_80%,var(--card))]"
        : variant === "skeleton"
          ? "bg-[color-mix(in_srgb,var(--background)_30%,var(--card))]"
          : "bg-[color-mix(in_srgb,var(--background)_30%,var(--card))] transition-colors group-hover/row:bg-card group-focus-visible/row:bg-card group-has-aria-expanded/row:bg-card group-data-[state=selected]/row:bg-[color-mix(in_srgb,var(--muted)_70%,var(--card))]";

    return {
      style,
      className: cn(
        "sticky",
        variant === "head" ? "z-20" : "z-10",
        bgClass,
        isLeftBoundary &&
          scrollEdges.left &&
          "shadow-[inset_-1px_0_0_var(--border)] after:pointer-events-none after:absolute after:inset-y-0 after:-right-2.5 after:w-2.5 after:bg-linear-to-r after:from-black/[0.045] after:to-transparent dark:after:from-black/35",
        isRightBoundary &&
          scrollEdges.right &&
          "shadow-[inset_1px_0_0_var(--border)] before:pointer-events-none before:absolute before:inset-y-0 before:-left-2.5 before:w-2.5 before:bg-linear-to-l before:from-black/[0.045] before:to-transparent dark:before:from-black/35",
        meta?.cellClassName
      ),
    };
  };

  return (
    <div className={cn("flex flex-col gap-3", className)}>
      {hasToolbar ? (
        <div className="flex flex-wrap items-center gap-2">
          {showSearch ? (
            <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                value={globalFilter}
                onChange={(e) => {
                  const next = e.target.value;
                  if (isControlledSearch) {
                    onSearchChange?.(next);
                  } else {
                    setInternalFilter(next);
                  }
                }}
                placeholder={searchPlaceholder || t("common.search")}
                className="pl-8"
              />
            </div>
          ) : null}
          {filterSlot}
          <div className="ml-auto flex items-center gap-2">
            {toolbarActions}
            {enableColumnVisibility && hideableColumns.length > 0 ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" className="gap-1.5">
                    <SlidersHorizontal className="size-3.5" />
                    <span>{t("common.columns")}</span>
                    {hasHiddenHideableColumns ? (
                      <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                        {visibleHideableCount}/{hideableColumns.length}
                      </span>
                    ) : null}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-44">
                  {hideableColumns.map((column) => (
                    <DropdownMenuCheckboxItem
                      key={column.id}
                      checked={column.getIsVisible()}
                      onCheckedChange={(checked) => column.toggleVisibility(Boolean(checked))}
                    >
                      {typeof column.columnDef.header === "string"
                        ? column.columnDef.header
                        : column.id}
                    </DropdownMenuCheckboxItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="@container overflow-hidden rounded-[6px] bg-card shadow-[var(--geist-shadow-subtle)]">
        <Table
          containerRef={hasStickyColumns ? tableContainerRef : undefined}
          className={hasStickyColumns ? "border-separate border-spacing-0" : undefined}
        >
          <TableHeader>
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow
                key={headerGroup.id}
                className="border-b border-border bg-background/80 hover:bg-background/80"
              >
                {headerGroup.headers.map((header) => {
                  const canSort = enableSorting && header.column.getCanSort();
                  const sortState = header.column.getIsSorted();
                  const presentation = getCellPresentation(
                    header.column.id,
                    header.column.columnDef,
                    "head"
                  );
                  return (
                    <TableHead
                      key={header.id}
                      style={presentation.style}
                      aria-sort={
                        canSort
                          ? sortState === "asc"
                            ? "ascending"
                            : sortState === "desc"
                              ? "descending"
                              : "none"
                          : undefined
                      }
                      className={cn(
                        "h-9 text-xs font-medium text-muted-foreground",
                        hasStickyColumns && "border-b border-border",
                        centerColumns && "text-center",
                        presentation.className
                      )}
                    >
                      {header.isPlaceholder ? null : canSort ? (
                        <button
                          type="button"
                          onClick={header.column.getToggleSortingHandler()}
                          className={cn(
                            "inline-flex cursor-pointer items-center gap-1 rounded-[2px] py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none",
                            centerColumns
                              ? "mx-auto justify-center px-1.5 text-center"
                              : "-ml-1 px-1 text-left"
                          )}
                        >
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          {sortState === "asc" ? (
                            <ArrowUp className="size-3 text-foreground" />
                          ) : sortState === "desc" ? (
                            <ArrowDown className="size-3 text-foreground" />
                          ) : (
                            <ArrowUpDown className="size-3 opacity-45" />
                          )}
                        </button>
                      ) : (
                        flexRender(header.column.columnDef.header, header.getContext())
                      )}
                    </TableHead>
                  );
                })}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {loading ? (
              Array.from({ length: skeletonRows }).map((_, rIdx) => (
                <TableRow
                  key={`skeleton-${rIdx}`}
                  className={cn(
                    "border-b border-border hover:bg-transparent",
                    hasStickyColumns &&
                      "[&>td]:border-b [&>td]:border-border last:[&>td]:border-b-0"
                  )}
                >
                  {visibleLeafColumns.map((col, cIdx) => {
                    const presentation = getCellPresentation(col.id, col.columnDef, "skeleton");
                    return (
                      <TableCell
                        key={`skeleton-${rIdx}-${cIdx}`}
                        style={presentation.style}
                        className={cn(centerColumns && "text-center", presentation.className)}
                      >
                        <Skeleton
                          className={cn("h-4 w-full max-w-[160px]", centerColumns && "mx-auto")}
                        />
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))
            ) : rows.length > 0 ? (
              rows.map((row) => (
                <TableRow
                  key={row.id}
                  data-state={row.getIsSelected() ? "selected" : undefined}
                  tabIndex={onRowClick ? 0 : undefined}
                  onClick={
                    onRowClick
                      ? (event) => {
                          if (event.defaultPrevented) return;
                          if (shouldIgnoreRowActivation(event.target, event.currentTarget)) return;
                          if (typeof window !== "undefined") {
                            const sel = window.getSelection()?.toString();
                            if (sel && sel.trim().length > 0) return;
                          }
                          onRowClick(row.original);
                        }
                      : undefined
                  }
                  onKeyDown={
                    onRowClick
                      ? (event) => {
                          if (event.defaultPrevented || event.repeat) return;
                          if (event.key !== "Enter" && event.key !== " ") return;
                          if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) {
                            return;
                          }
                          if (shouldIgnoreRowActivation(event.target, event.currentTarget)) return;
                          event.preventDefault();
                          onRowClick(row.original);
                        }
                      : undefined
                  }
                  className={cn(
                    "group/row border-b border-border bg-background/30 transition-colors hover:bg-card",
                    hasStickyColumns &&
                      "[&>td]:border-b [&>td]:border-border last:[&>td]:border-b-0",
                    onRowClick &&
                      "cursor-pointer focus-visible:bg-card focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none focus-visible:ring-inset"
                  )}
                >
                  {row.getVisibleCells().map((cell) => {
                    const presentation = getCellPresentation(
                      cell.column.id,
                      cell.column.columnDef,
                      "body"
                    );
                    return (
                      <TableCell
                        key={cell.id}
                        style={presentation.style}
                        className={cn(centerColumns && "text-center", presentation.className)}
                      >
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))
            ) : (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={visibleColumnsCount} className="p-0! text-center">
                  <div className="sticky left-0 flex w-[100cqi] flex-col items-center justify-center px-4 py-12">
                    <div className="mx-auto flex max-w-sm flex-col items-center gap-1.5 whitespace-normal">
                      <p className="text-sm font-[450] text-foreground">
                        {emptyTitle || (globalFilter ? t("common.noResults") : t("common.empty"))}
                      </p>
                      {emptyDescription ? (
                        <p className="text-xs text-muted-foreground">{emptyDescription}</p>
                      ) : null}
                      {emptyAction ? <div className="mt-2">{emptyAction}</div> : null}
                    </div>
                  </div>
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      {enablePagination && totalFiltered > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <div className="flex items-center gap-3 tabular-nums">
            {enableRowSelection && selectedCount > 0 ? (
              <span>{t("common.selected", { count: selectedCount })}</span>
            ) : null}
            <span>{t("common.totalRows", { count: totalFiltered })}</span>
          </div>
          {table.getPageCount() > 1 ? (
            <div className="flex items-center gap-2">
              <span className="tabular-nums">
                {t("common.pageOf", {
                  page: table.getState().pagination.pageIndex + 1,
                  total: table.getPageCount(),
                })}
              </span>
              <div className="flex items-center gap-1">
                <Button
                  variant="outline"
                  size="icon-sm"
                  aria-label={t("common.prev")}
                  disabled={!table.getCanPreviousPage()}
                  onClick={() => table.previousPage()}
                >
                  <ChevronLeft className="size-4" />
                </Button>
                <Button
                  variant="outline"
                  size="icon-sm"
                  aria-label={t("common.next")}
                  disabled={!table.getCanNextPage()}
                  onClick={() => table.nextPage()}
                >
                  <ChevronRight className="size-4" />
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
