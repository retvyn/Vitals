export const URL_SCHEME_RE = /^([a-zA-Z][a-zA-Z0-9+.-]*):/;
const RAW_ABS_URL_RE = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/;

export function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export function pathUnescapeOnce(input: string): string | null {
  if (!input.includes("%")) return input;
  if (/%(?![0-9a-fA-F]{2})/.test(input)) return null;
  return input.replace(/%([0-9a-fA-F]{2})/g, (_, hex: string) =>
    String.fromCharCode(parseInt(hex, 16))
  );
}

export function unescapePath(raw: string, maxRounds = 3): { value: string; ok: boolean } {
  let cur = raw;
  for (let i = 0; i < maxRounds; i += 1) {
    const next = pathUnescapeOnce(cur);
    if (next === null) return { value: "", ok: false };
    if (next === cur) return { value: cur, ok: true };
    cur = next;
  }
  return { value: cur, ok: true };
}

export function isAmbiguousIPv4LiteralHost(host: string): boolean {
  const v = host
    .toLowerCase()
    .replace(/^[[\]]+|[[\]]+$/g, "")
    .replace(/\.+$/, "");
  const parts = v.split(".");
  if (
    !v ||
    v.includes(":") ||
    parts.length > 4 ||
    parts.some((p) => !/^(?:0x[0-9a-f]+|[0-9]+)$/.test(p))
  ) {
    return false;
  }
  return (
    parts.length !== 4 ||
    parts.some((p) => {
      const n = Number(p);
      return (
        (p.length > 1 && p.startsWith("0")) ||
        !Number.isInteger(n) ||
        n < 0 ||
        n > 255 ||
        String(n) !== p
      );
    })
  );
}

function isAllowedPublicV4(a: number, b: number, c: number, d: number): boolean {
  if ((a | b | c | d) < 0 || a > 255 || b > 255 || c > 255 || d > 255) return false;
  const bc = (b << 8) | c;
  return (
    a !== 0 &&
    a !== 10 &&
    a !== 127 &&
    a < 224 &&
    !(a === 100 && (b & 0xc0) === 64) &&
    !(a === 169 && b === 254) &&
    !(a === 172 && (b & 0xf0) === 16) &&
    !(
      a === 192 &&
      (b === 168 ||
        bc === 0 ||
        bc === 2 ||
        bc === 0x1fc4 ||
        bc === 0x34c1 ||
        bc === 0x5863 ||
        bc === 0xaf30)
    ) &&
    !(a === 198 && ((b & 0xfe) === 18 || (b === 51 && c === 100))) &&
    !(a === 203 && b === 0 && c === 113)
  );
}

function parseIPv4Octets(host: string): [number, number, number, number] | null {
  const parts = host.split(".");
  if (
    parts.length !== 4 ||
    parts.some((p) => !/^(0|[1-9][0-9]{0,2})$/.test(p) || Number(p) > 255)
  ) {
    return null;
  }
  return [Number(parts[0]), Number(parts[1]), Number(parts[2]), Number(parts[3])];
}

function parseIPv6Bytes(raw: string): Uint8Array | null {
  let addr = raw;
  let embeddedV4: [number, number, number, number] | null = null;
  const lastColon = addr.lastIndexOf(":");
  if (lastColon >= 0 && addr.slice(lastColon + 1).includes(".")) {
    embeddedV4 = parseIPv4Octets(addr.slice(lastColon + 1));
    if (!embeddedV4) return null;
    addr = lastColon === 1 && addr.startsWith("::") ? "::" : addr.slice(0, lastColon);
  }
  const halves = addr.split("::");
  if (halves.length > 2) return null;
  const parseHalf = (s: string) =>
    !s ? [] : s.split(":").map((g) => (/^[0-9a-fA-F]{1,4}$/.test(g) ? parseInt(g, 16) : -1));
  const head = parseHalf(halves[0]);
  const tail = halves.length === 2 ? parseHalf(halves[1]) : [];
  const target = embeddedV4 ? 6 : 8;
  const fill = halves.length === 2 ? target - head.length - tail.length : 0;
  if (
    head.includes(-1) ||
    tail.includes(-1) ||
    (halves.length === 2 ? fill < 0 : head.length !== target)
  ) {
    return null;
  }
  const bytes = new Uint8Array(16);
  const groups = [...head, ...new Array<number>(fill).fill(0), ...tail];
  for (let i = 0; i < groups.length; i += 1) {
    bytes[i * 2] = (groups[i] >> 8) & 0xff;
    bytes[i * 2 + 1] = groups[i] & 0xff;
  }
  if (embeddedV4) bytes.set(embeddedV4, 12);
  return bytes;
}

function isAllowedPublicV6Bytes(b: Uint8Array): boolean {
  if (b.slice(0, 10).every((v) => v === 0) && b[10] === 0xff && b[11] === 0xff) {
    return isAllowedPublicV4(b[12], b[13], b[14], b[15]);
  }
  const a = b[0];
  return (
    a !== 0 &&
    a !== 0xfc &&
    a !== 0xfd &&
    a !== 0xff &&
    !(a === 0x01 && b[1] === 0 && b.slice(2, 8).every((v) => v === 0)) &&
    !(
      a === 0x20 &&
      ((b[1] === 0x01 && ((b[2] & 0xfe) === 0 || (b[2] === 0x0d && b[3] === 0xb8))) ||
        b[1] === 0x02)
    ) &&
    !(a === 0x3f && b[1] === 0xff && (b[2] & 0xf0) === 0) &&
    !(a === 0x5f && b[1] === 0) &&
    !(a === 0xfe && (b[1] & 0x80) !== 0)
  );
}

export function isPrivateOrReservedHostLiteral(rawHost: string): boolean {
  const host = rawHost
    .toLowerCase()
    .replace(/^[[\]]+|[[\]]+$/g, "")
    .replace(/\.+$/, "");
  if (!host || host.includes("%") || isAmbiguousIPv4LiteralHost(host)) return true;
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  const v4 = parseIPv4Octets(host);
  if (v4) return !isAllowedPublicV4(...v4);
  if (host.includes(":")) {
    const v6 = parseIPv6Bytes(host);
    return !v6 || !isAllowedPublicV6Bytes(v6);
  }
  return false;
}

export function normalizeSafePublicURL(
  value: string | undefined | null,
  options: { allowRelativePath?: boolean } = {}
): string {
  const raw = String(value || "").trim();
  if (!raw || raw.startsWith("//") || raw.includes("\\") || hasControlChar(raw)) {
    return "";
  }
  const isExplicit = /^https?:\/\//i.test(raw) || raw.startsWith("/");
  if (!isExplicit && (!options.allowRelativePath || URL_SCHEME_RE.test(raw))) {
    return "";
  }
  const base = typeof window !== "undefined" ? window.location.href : "https://vitals.invalid/";
  try {
    const parsed = new URL(raw, base);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? raw : "";
  } catch {
    return "";
  }
}

type ValidatedHTTPParts = {
  scheme: "http" | "https";
  rawHostname: string;
  rawPath: string;
};

export function normalizeHTTPURLInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || hasControlChar(trimmed) || /\s/.test(trimmed)) return trimmed;
  const m = RAW_ABS_URL_RE.exec(trimmed);
  if (!m) return trimmed;
  const scheme = m[1].toLowerCase();
  if (scheme !== "http" && scheme !== "https") return trimmed;
  const [, rawScheme, rawAuthority, rawPath, rawQuery, rawFragment] = m;
  if (
    !rawAuthority ||
    rawAuthority.includes("@") ||
    rawAuthority.startsWith("[") ||
    !rawAuthority.includes(":")
  ) {
    return trimmed;
  }
  const rebuild = (nextAuth: string) =>
    `${rawScheme}://${nextAuth}${rawPath}${rawQuery !== undefined ? `?${rawQuery}` : ""}${rawFragment !== undefined ? `#${rawFragment}` : ""}`;
  if (parseIPv6Bytes(rawAuthority)) {
    return rebuild(`[${rawAuthority}]`);
  }
  const lastColon = rawAuthority.lastIndexOf(":");
  if (lastColon > 0) {
    const hostPart = rawAuthority.slice(0, lastColon);
    const portPart = rawAuthority.slice(lastColon + 1);
    if (/^[0-9]+$/.test(portPart)) {
      const port = Number.parseInt(portPart, 10);
      if (port >= 1 && port <= 65535 && parseIPv6Bytes(hostPart)) {
        return rebuild(`[${hostPart}]:${portPart}`);
      }
    }
  }
  return trimmed;
}

export function parseValidHTTPURL(
  trimmed: string,
  options: { httpsOnly?: boolean; disallowQuery?: boolean; disallowFragment?: boolean }
): ValidatedHTTPParts | null {
  const m = RAW_ABS_URL_RE.exec(trimmed);
  if (!m) return null;
  const scheme = m[1].toLowerCase();
  if (scheme !== "https" && (options.httpsOnly || scheme !== "http")) return null;
  const [, , rawAuthority, rawPath, rawQuery = "", rawFragment = ""] = m;
  if (!rawAuthority || /\s/.test(rawAuthority) || rawAuthority.includes("@")) return null;

  let rawHostname = rawAuthority;
  if (rawAuthority.startsWith("[")) {
    const closeIdx = rawAuthority.indexOf("]");
    if (closeIdx < 0 || !/^(?::[0-9]*)?$/.test(rawAuthority.slice(closeIdx + 1))) return null;
    rawHostname = rawAuthority.slice(1, closeIdx);
  } else if (rawAuthority.includes(":")) {
    const colonIdx = rawAuthority.indexOf(":");
    if (
      rawAuthority.indexOf(":", colonIdx + 1) >= 0 ||
      !/^[0-9]*$/.test(rawAuthority.slice(colonIdx + 1))
    ) {
      return null;
    }
    rawHostname = rawAuthority.slice(0, colonIdx);
  }

  if (
    !rawHostname ||
    rawHostname.includes("%") ||
    isAmbiguousIPv4LiteralHost(rawHostname) ||
    (options.disallowQuery && rawQuery !== "") ||
    (options.disallowFragment && rawFragment !== "") ||
    pathUnescapeOnce(rawPath) === null
  ) {
    return null;
  }
  try {
    if (!new URL(trimmed).hostname) return null;
  } catch {
    return null;
  }
  return { scheme: scheme as "http" | "https", rawHostname, rawPath };
}

export function hasPathTraversalSegment(rawPath: string): boolean {
  return rawPath
    .trim()
    .split("/")
    .some((seg) => {
      const decoded = unescapePath(seg, 3);
      return decoded.ok && decoded.value === "..";
    });
}
