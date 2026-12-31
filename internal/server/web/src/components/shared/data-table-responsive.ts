import { useSyncExternalStore } from "react";
import type { VisibilityState } from "@tanstack/react-table";

export type TableStickySide = "left" | "right";

export type TableResponsiveTier = "mobile" | "tablet" | "desktop" | "wide";

export const TABLE_RESPONSIVE_BREAKPOINTS = {
  tablet: 768,
  desktop: 1024,
  wide: 1280,
} as const;

type TableResponsiveBreakpoint =
  (typeof TABLE_RESPONSIVE_BREAKPOINTS)[keyof typeof TABLE_RESPONSIVE_BREAKPOINTS];

export interface DataTableColumnMeta {
  /** Minimum viewport breakpoint width (px) at which this column is shown by default. */
  minWidth?: TableResponsiveBreakpoint;
  /** Pin this column to the left or right edge when the table scrolls horizontally. */
  sticky?: TableStickySide;
  /** Explicit CSS offset (e.g. "36px") for columns pinned adjacent to another pinned column. */
  stickyOffset?: string;
  /** Optional class names applied to both header and body cells of this column. */
  cellClassName?: string;
}

export interface ResponsiveColumnSpec {
  id: string;
  minWidth?: number;
  enableHiding?: boolean;
}

export interface HorizontalScrollEdges {
  left: boolean;
  right: boolean;
}

const SCROLL_EDGE_TOLERANCE_PX = 2;

export function resolveViewportTier(viewportWidth: number): TableResponsiveTier {
  if (!Number.isFinite(viewportWidth) || viewportWidth < TABLE_RESPONSIVE_BREAKPOINTS.tablet) {
    return "mobile";
  }
  if (viewportWidth < TABLE_RESPONSIVE_BREAKPOINTS.desktop) {
    return "tablet";
  }
  if (viewportWidth < TABLE_RESPONSIVE_BREAKPOINTS.wide) {
    return "desktop";
  }
  return "wide";
}

export function resolveTierMinWidth(tier: TableResponsiveTier): number {
  switch (tier) {
    case "mobile":
      return 0;
    case "tablet":
      return TABLE_RESPONSIVE_BREAKPOINTS.tablet;
    case "desktop":
      return TABLE_RESPONSIVE_BREAKPOINTS.desktop;
    case "wide":
      return TABLE_RESPONSIVE_BREAKPOINTS.wide;
  }
}

export function resolveResponsiveColumnVisibility(
  columns: readonly ResponsiveColumnSpec[],
  viewportWidth: number,
  userOverrides: Readonly<VisibilityState> = {}
): VisibilityState {
  const safeWidth = Number.isFinite(viewportWidth) ? viewportWidth : 0;
  const result: VisibilityState = {};
  for (const col of columns) {
    if (!col.id) continue;
    if (col.enableHiding === false) {
      result[col.id] = true;
      continue;
    }
    const defaultVisible =
      col.minWidth === undefined || col.minWidth <= 0 || safeWidth >= col.minWidth;
    const override = userOverrides[col.id];
    const visible = typeof override === "boolean" ? override : defaultVisible;
    if (!visible) {
      result[col.id] = false;
    } else if (col.id in userOverrides) {
      result[col.id] = true;
    }
  }
  return result;
}

export function reconcileColumnVisibilityOverrides(
  columns: readonly ResponsiveColumnSpec[],
  viewportWidth: number,
  nextVisibility: Readonly<VisibilityState>,
  prevOverrides: Readonly<VisibilityState>
): VisibilityState {
  const safeWidth = Number.isFinite(viewportWidth) ? viewportWidth : 0;
  const prevResolved = resolveResponsiveColumnVisibility(columns, safeWidth, prevOverrides);
  const nextOverrides: VisibilityState = { ...prevOverrides };
  for (const col of columns) {
    if (!col.id || col.enableHiding === false) {
      if (col.id) delete nextOverrides[col.id];
      continue;
    }
    const prevVisible = prevResolved[col.id] ?? true;
    const nextVisible = nextVisibility[col.id] ?? true;
    if (nextVisible === prevVisible) {
      continue;
    }
    const defaultVisible =
      col.minWidth === undefined || col.minWidth <= 0 || safeWidth >= col.minWidth;
    if (nextVisible === defaultVisible) {
      delete nextOverrides[col.id];
    } else {
      nextOverrides[col.id] = nextVisible;
    }
  }
  return nextOverrides;
}

export function computeTableScrollEdges(
  scrollLeft: number,
  clientWidth: number,
  scrollWidth: number
): HorizontalScrollEdges {
  const maxScroll = Math.max(0, scrollWidth - clientWidth);
  return {
    left: scrollLeft > SCROLL_EDGE_TOLERANCE_PX,
    right: maxScroll - scrollLeft > SCROLL_EDGE_TOLERANCE_PX,
  };
}

function subscribeNoop(): () => void {
  return () => {};
}

function getWideTier(): TableResponsiveTier {
  return "wide";
}

function subscribeViewportTier(onChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const queries = [
    window.matchMedia(`(min-width: ${TABLE_RESPONSIVE_BREAKPOINTS.tablet}px)`),
    window.matchMedia(`(min-width: ${TABLE_RESPONSIVE_BREAKPOINTS.desktop}px)`),
    window.matchMedia(`(min-width: ${TABLE_RESPONSIVE_BREAKPOINTS.wide}px)`),
  ];
  for (const mq of queries) {
    mq.addEventListener("change", onChange);
  }
  return () => {
    for (const mq of queries) {
      mq.removeEventListener("change", onChange);
    }
  };
}

function readViewportTierSnapshot(): TableResponsiveTier {
  if (typeof window === "undefined") return "wide";
  if (typeof window.matchMedia === "function") {
    if (window.matchMedia(`(min-width: ${TABLE_RESPONSIVE_BREAKPOINTS.wide}px)`).matches) {
      return "wide";
    }
    if (window.matchMedia(`(min-width: ${TABLE_RESPONSIVE_BREAKPOINTS.desktop}px)`).matches) {
      return "desktop";
    }
    if (window.matchMedia(`(min-width: ${TABLE_RESPONSIVE_BREAKPOINTS.tablet}px)`).matches) {
      return "tablet";
    }
    return "mobile";
  }
  return resolveViewportTier(window.innerWidth);
}

export function useTableViewportTier(enabled: boolean): TableResponsiveTier {
  return useSyncExternalStore(
    enabled ? subscribeViewportTier : subscribeNoop,
    enabled ? readViewportTierSnapshot : getWideTier,
    getWideTier
  );
}
