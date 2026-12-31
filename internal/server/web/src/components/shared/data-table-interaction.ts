export const INTERACTIVE_ROW_TARGET_SELECTOR =
  'a,button,input,select,textarea,label,summary,[contenteditable=""],[contenteditable="true"],[role="button"],[role="checkbox"],[role="switch"],[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"],[role="option"],[role="combobox"],[role="link"],[role="tab"],[role="radio"],[role="slider"],[role="spinbutton"]';

interface ClosestCapableNode {
  closest?: (selector: string) => unknown;
  parentElement?: ClosestCapableNode | null;
}

interface ContainsCapableNode {
  contains?: (other: unknown) => boolean;
}

export function shouldIgnoreRowActivation(target: unknown, currentTarget: unknown): boolean {
  if (!target || target === currentTarget) return false;
  const candidate = target as ClosestCapableNode;
  const element =
    typeof candidate.closest === "function" ? candidate : (candidate.parentElement ?? null);
  if (!element || typeof element.closest !== "function") return false;

  const row = currentTarget as ContainsCapableNode | null;
  if (row && typeof row.contains === "function" && !row.contains(element)) {
    return true;
  }

  const interactive = element.closest(INTERACTIVE_ROW_TARGET_SELECTOR);
  if (!interactive || interactive === currentTarget) return false;
  if (row && typeof row.contains === "function") {
    return row.contains(interactive);
  }
  return true;
}
