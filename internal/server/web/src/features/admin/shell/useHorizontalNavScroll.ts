import { useEffect, useRef, useState } from "react";

export interface HorizontalNavFade {
  left: boolean;
  right: boolean;
}

const FADE_EDGE_TOLERANCE_PX = 2;
const ACTIVE_SAFE_PADDING_LEFT_PX = 24;
const ACTIVE_SAFE_PADDING_RIGHT_PX = 36;

export function computeHorizontalNavFade(
  scrollLeft: number,
  clientWidth: number,
  scrollWidth: number
): HorizontalNavFade {
  const maxScroll = Math.max(0, scrollWidth - clientWidth);
  return {
    left: scrollLeft > FADE_EDGE_TOLERANCE_PX,
    right: maxScroll - scrollLeft > FADE_EDGE_TOLERANCE_PX,
  };
}

export function computeHorizontalActiveScrollLeft(params: {
  scrollLeft: number;
  clientWidth: number;
  scrollWidth: number;
  itemOffsetLeft: number;
  itemOffsetWidth: number;
}): number {
  const { scrollLeft, clientWidth, scrollWidth, itemOffsetLeft, itemOffsetWidth } = params;
  const maxScroll = Math.max(0, scrollWidth - clientWidth);
  if (maxScroll <= FADE_EDGE_TOLERANCE_PX) return 0;

  const itemRight = itemOffsetLeft + itemOffsetWidth;
  const visibleLeft =
    scrollLeft + (scrollLeft > FADE_EDGE_TOLERANCE_PX ? ACTIVE_SAFE_PADDING_LEFT_PX : 0);
  const visibleRight =
    scrollLeft +
    clientWidth -
    (maxScroll - scrollLeft > FADE_EDGE_TOLERANCE_PX ? ACTIVE_SAFE_PADDING_RIGHT_PX : 0);

  if (itemOffsetLeft >= visibleLeft && itemRight <= visibleRight) {
    return scrollLeft;
  }

  const centered = itemOffsetLeft - Math.max(0, (clientWidth - itemOffsetWidth) / 2);
  return Math.max(0, Math.min(maxScroll, Math.round(centered)));
}

export function useHorizontalNavScroll(activeKey: string, layoutKey: string) {
  const navRef = useRef<HTMLElement | null>(null);
  const [navFade, setNavFade] = useState<HorizontalNavFade>({ left: false, right: false });

  useEffect(() => {
    const el = navRef.current;
    if (!el) return;
    let disposed = false;

    const updateFade = () => {
      if (disposed) return;
      const next = computeHorizontalNavFade(el.scrollLeft, el.clientWidth, el.scrollWidth);
      setNavFade((prev) => (prev.left === next.left && prev.right === next.right ? prev : next));
    };

    const ensureActiveVisible = () => {
      if (disposed) return;
      const activeEl = el.querySelector<HTMLElement>('[aria-current="page"]');
      if (activeEl) {
        const navRect = el.getBoundingClientRect();
        const activeRect = activeEl.getBoundingClientRect();
        const nextLeft = computeHorizontalActiveScrollLeft({
          scrollLeft: el.scrollLeft,
          clientWidth: el.clientWidth,
          scrollWidth: el.scrollWidth,
          itemOffsetLeft: activeRect.left - navRect.left + el.scrollLeft,
          itemOffsetWidth: activeRect.width,
        });
        if (Math.abs(nextLeft - el.scrollLeft) > 1) {
          el.scrollLeft = nextLeft;
        }
      }
      updateFade();
    };

    const rafId = window.requestAnimationFrame(ensureActiveVisible);
    el.addEventListener("scroll", updateFade, { passive: true });
    window.addEventListener("resize", ensureActiveVisible);
    const ro =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(ensureActiveVisible) : null;
    ro?.observe(el);
    void document.fonts?.ready.then(ensureActiveVisible);

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      el.removeEventListener("scroll", updateFade);
      window.removeEventListener("resize", ensureActiveVisible);
      ro?.disconnect();
    };
  }, [activeKey, layoutKey]);

  return { navRef, navFade };
}
