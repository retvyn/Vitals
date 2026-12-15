import { useEffect, useMemo, useState, type ReactNode } from "react";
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

export interface DataTableProps<TData, TValue = unknown> {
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
  enableRowSelection?: boolean;
  onSelectedRowsChange?: (rows: TData[]) => void;
  onRowClick?: (row: TData) => void;
  getRowId?: (row: TData, index: number) => string;
  emptyTitle?: ReactNode;
  emptyDescription?: ReactNode;
  emptyAction?: ReactNode;
  initialColumnVisibility?: VisibilityState;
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
  pageSize = 20,
  enableRowSelection = false,
  onSelectedRowsChange,
  onRowClick,
  getRowId,
  emptyTitle,
  emptyDescription,
  emptyAction,
  initialColumnVisibility,
  centerColumns = false,
  className,
}: DataTableProps<TData, TValue>) {
  const { t } = useI18n();
  const [sorting, setSorting] = useState<SortingState>([]);
  const [internalFilter, setInternalFilter] = useState("");
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>(
    initialColumnVisibility ?? {},
  );
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize,
  });

  const isControlledSearch = searchValue !== undefined;
  const globalFilter = isControlledSearch ? searchValue : internalFilter;

  const effectiveColumns = useMemo<ColumnDef<TData, TValue>[]>(() => {
    if (!enableRowSelection) return columns;
    const selectCol: ColumnDef<TData, TValue> = {
      id: "__select",
      enableSorting: false,
      enableHiding: false,
      header: ({ table }) => (
        <Checkbox
          aria-label="Select all"
          checked={
            table.getIsAllPageRowsSelected() ||
            (table.getIsSomePageRowsSelected() && "indeterminate")
          }
          onCheckedChange={(checked) => table.toggleAllPageRowsSelected(Boolean(checked))}
        />
      ),
      cell: ({ row }) => (
        <Checkbox
          aria-label="Select row"
          checked={row.getIsSelected()}
          onClick={(e) => e.stopPropagation()}
          onCheckedChange={(checked) => row.toggleSelected(Boolean(checked))}
        />
      ),
    };
    return [selectCol, ...columns];
  }, [columns, enableRowSelection]);

  const table = useReactTable({
    data,
    columns: effectiveColumns,
    getRowId,
    state: {
      sorting,
      globalFilter,
      columnVisibility,
      rowSelection,
      ...(enablePagination ? { pagination } : {}),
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
    onColumnVisibilityChange: setColumnVisibility,
    onRowSelectionChange: setRowSelection,
    onPaginationChange: setPagination,
    getCoreRowModel: getCoreRowModel(),
    ...(enableSorting ? { getSortedRowModel: getSortedRowModel() } : {}),
    getFilteredRowModel: getFilteredRowModel(),
    ...(enablePagination ? { getPaginationRowModel: getPaginationRowModel() } : {}),
  });

  useEffect(() => {
    if (!enableRowSelection || !onSelectedRowsChange) return;
    onSelectedRowsChange(table.getSelectedRowModel().rows.map((r) => r.original));
  }, [enableRowSelection, onSelectedRowsChange, rowSelection, table]);

  const rows = table.getRowModel().rows;
  const visibleColumnsCount = Math.max(1, table.getVisibleLeafColumns().length);
  const hideableColumns = table.getAllColumns().filter((col) => col.getCanHide());
  const selectedCount = Object.keys(rowSelection).length;
  const totalFiltered = table.getFilteredRowModel().rows.length;
  const hasToolbar =
    showSearch || Boolean(filterSlot) || enableColumnVisibility || Boolean(toolbarActions);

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

      <div className="overflow-hidden rounded-[6px] bg-card shadow-[var(--geist-shadow-subtle)]">
        <Table>
          <TableHeader>
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow
                key={headerGroup.id}
                className="border-b border-border bg-background/80 hover:bg-background/80"
              >
                {headerGroup.headers.map((header) => {
                  const canSort = enableSorting && header.column.getCanSort();
                  const sortState = header.column.getIsSorted();
                  return (
                    <TableHead
                      key={header.id}
                      className={cn(
                        "h-9 font-mono text-[11px] font-normal tracking-[0.071em] uppercase text-muted-foreground",
                        centerColumns && "text-center",
                      )}
                    >
                      {header.isPlaceholder ? null : canSort ? (
                        <button
                          type="button"
                          onClick={header.column.getToggleSortingHandler()}
                          className={cn(
                            "inline-flex items-center gap-1 rounded-[2px] py-0.5 font-mono text-[11px] font-normal tracking-[0.071em] uppercase text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30",
                            centerColumns
                              ? "mx-auto justify-center px-1.5 text-center"
                              : "-ml-1 px-1 text-left",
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
                <TableRow key={`skeleton-${rIdx}`} className="border-b border-border hover:bg-transparent">
                  {Array.from({ length: visibleColumnsCount }).map((__, cIdx) => (
                    <TableCell
                      key={`skeleton-${rIdx}-${cIdx}`}
                      className={centerColumns ? "text-center" : undefined}
                    >
                      <Skeleton className={cn("h-4 w-full max-w-[160px]", centerColumns && "mx-auto")} />
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : rows.length > 0 ? (
              rows.map((row) => (
                <TableRow
                  key={row.id}
                  data-state={row.getIsSelected() ? "selected" : undefined}
                  onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                  className={cn(
                    "border-b border-border bg-background/30 transition-colors hover:bg-card",
                    onRowClick && "cursor-pointer",
                  )}
                >
                  {row.getVisibleCells().map((cell) => (
                    <TableCell key={cell.id} className={centerColumns ? "text-center" : undefined}>
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={visibleColumnsCount} className="py-12 text-center">
                  <div className="mx-auto flex max-w-sm flex-col items-center gap-1.5">
                    <p className="text-sm font-[450] text-foreground">
                      {emptyTitle || (globalFilter ? t("common.noResults") : t("common.empty"))}
                    </p>
                    {emptyDescription ? (
                      <p className="text-xs text-muted-foreground">{emptyDescription}</p>
                    ) : null}
                    {emptyAction ? <div className="mt-2">{emptyAction}</div> : null}
                  </div>
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      {enablePagination && totalFiltered > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] tracking-[0.04em] text-muted-foreground">
          <div className="tabular-nums">
            {enableRowSelection && selectedCount > 0
              ? `${t("common.selected", { count: selectedCount })} · `
              : ""}
            {t("common.totalRows", { count: totalFiltered })}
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
