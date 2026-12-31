import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import {
  createTable,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
} from "@tanstack/react-table";
import {
  buildPaginationResetToken,
  clampPaginationState,
  computeMaxPageIndex,
  resolveDataTablePaginationOptions,
} from "../src/components/shared/data-table-pagination.ts";
import {
  INTERACTIVE_ROW_TARGET_SELECTOR,
  shouldIgnoreRowActivation,
} from "../src/components/shared/data-table-interaction.ts";
import {
  TABLE_RESPONSIVE_BREAKPOINTS,
  computeTableScrollEdges,
  reconcileColumnVisibilityOverrides,
  resolveResponsiveColumnVisibility,
  resolveTierMinWidth,
  resolveViewportTier,
} from "../src/components/shared/data-table-responsive.ts";
import {
  computeHorizontalActiveScrollLeft,
  computeHorizontalNavFade,
} from "../src/features/admin/shell/useHorizontalNavScroll.ts";
import {
  MBPS_TO_BYTES_PER_SEC,
  alertInputToThreshold,
  alertThresholdToInput,
  buildRulePayload,
  makeRuleDraft,
  ruleConditionText,
  validateRuleDraft,
} from "../src/lib/alert-rules.ts";
import {
  buildAgentDockerCommand,
  buildAgentInstallCommand,
  buildAgentWindowsInstallCommand,
} from "../src/lib/agent-install.ts";
import {
  VITALS_GITHUB_URL,
  normalizePublicIconURL,
  resolvePublicHomeSubtitle,
  resolvePublicHomeTitle,
} from "../src/lib/format.ts";
import { enUS } from "../src/lib/i18n/en-US.ts";
import { zhCN } from "../src/lib/i18n/zh-CN.ts";
import {
  buildProbeChartSeries,
  clipLatencySpikes,
  interpolateLatencyGaps,
  mergeProbeHistoryWithLive,
  toProbeSeriesKey,
} from "../src/lib/latency.ts";
import { resolvePublicMonitorURL } from "../src/lib/api-core.ts";
import { resolveNodeGeo } from "../src/components/canvas/geo-data.ts";
import {
  computeOscPointFrac,
  drawOscilloscopeCanvas,
  findNearestOscPointIndex,
  resolveTraceStyles,
} from "../src/components/canvas/oscilloscope-renderer.ts";
import {
  filterNodesBySearch,
  isDiskHiddenByList,
  isSensitivePublicDiskModel,
  normalizeHiddenDisks,
  resolveNodeIdentitySummary,
  toggleHiddenDisk,
} from "../src/lib/node-helpers.ts";
import {
  buildChannelPayload,
  makeChannelDraft,
  toggleChannelSecretClear,
  validateChannelDraft,
} from "../src/lib/notify-channels.ts";
import {
  adminPageHref,
  hasAdminPageSections,
  resolveAdminPage,
  resolveAdminSection,
} from "../src/lib/sections.ts";
import {
  hasImportedSecretsRecovery,
  inspectImportedSecretsRecovery,
  isAmbiguousIPv4LiteralHost,
  isLoopbackAgentHost,
  isValidHTTPURL,
  isValidOIDCIssuerURL,
  missingSecretChannelsNotice,
  normalizeBasePath,
  normalizeHTTPURLInput,
  redactSecretsInObject,
  validateAdminPathInput,
  validateAgentEndpointInput,
  validatePublicImageURL,
  validatePublicSiteURLInput,
} from "../src/lib/validation.ts";
import {
  countMatchedNodes,
  toProbeFormState,
  validateProbeForm,
} from "../src/features/admin/fleet/probes/probe-utils.ts";
import { mergeNodeDelta } from "../src/lib/ws-helpers.ts";

test("normalizeBasePath hardens against traversal, schemes, and malformed encodings", () => {
  assert.equal(normalizeBasePath("/monitor/"), "/monitor");
  assert.equal(normalizeBasePath("monitor/sub/"), "/monitor/sub");
  assert.equal(normalizeBasePath("/"), "");
  assert.equal(normalizeBasePath(""), "");
  assert.equal(normalizeBasePath("//evil.example/path"), "");
  assert.equal(normalizeBasePath("https://evil.example/a"), "");
  assert.equal(normalizeBasePath("/a/../b"), "");
  assert.equal(normalizeBasePath("/a/%2e%2e/b"), "");
  assert.equal(normalizeBasePath("/a/%252e%252e/b"), "");
  assert.equal(normalizeBasePath("/a?foo=1"), "");
  assert.equal(normalizeBasePath("/a#frag"), "");
  assert.equal(normalizeBasePath("/a\\b"), "");
  assert.equal(normalizeBasePath("/a/%zz"), "");
});

test("resolveAdminSection supports direct sections, legacy aliases, and hash anchors", () => {
  assert.equal(resolveAdminPage("servers"), "servers");
  assert.equal(resolveAdminPage("unknown"), "dashboard");
  assert.equal(hasAdminPageSections("settings"), true);
  assert.equal(hasAdminPageSections("alerts"), true);
  assert.equal(hasAdminPageSections("servers"), false);

  assert.equal(resolveAdminSection("settings", "security"), "security");
  assert.equal(resolveAdminSection("settings", "oauth"), "security");
  assert.equal(resolveAdminSection("settings", "backup"), "system");
  assert.equal(resolveAdminSection("settings", "", "#settings-turnstile"), "security");
  assert.equal(resolveAdminSection("settings", "nonexistent"), "credentials");

  assert.equal(resolveAdminSection("alerts", "telegram"), "channels");
  assert.equal(resolveAdminSection("alerts", "feishu"), "channels");
  assert.equal(resolveAdminSection("alerts", null), "policy");
  assert.equal(resolveAdminSection("servers", "anything"), null);

  assert.equal(adminPageHref("dashboard"), "/admin/");
  assert.equal(adminPageHref("settings", "security"), "/admin/?page=settings&section=security");
});

test("validation rules enforce admin path, agent endpoint, public image URL, and OIDC SSRF guards", () => {
  assert.equal(validateAdminPathInput("/ops-console"), null);
  assert.notEqual(validateAdminPathInput("/"), null);
  assert.notEqual(validateAdminPathInput("/api"), null);
  assert.notEqual(validateAdminPathInput("/assets/custom"), null);
  assert.notEqual(validateAdminPathInput("/ws"), null);
  assert.notEqual(validateAdminPathInput("/dashboard"), null);
  assert.notEqual(validateAdminPathInput("/admin/../secret"), null);

  assert.equal(validateAgentEndpointInput("https://monitor.example.com:25012"), null);
  assert.equal(validateAgentEndpointInput("http://192.0.2.10:25012"), null);
  assert.notEqual(validateAgentEndpointInput("ftp://monitor.example.com"), null);
  assert.notEqual(validateAgentEndpointInput("https://monitor.example.com/?a=1"), null);

  assert.equal(validatePublicImageURL("/assets/logo.png"), null);
  assert.equal(validatePublicImageURL("https://cdn.example.com/bg.webp"), null);
  assert.notEqual(validatePublicImageURL("//cdn.example.com/bg.webp"), null);
  assert.notEqual(validatePublicImageURL("javascript:alert(1)"), null);
  assert.notEqual(validatePublicImageURL("/assets/../etc/passwd"), null);

  assert.equal(isValidOIDCIssuerURL("https://accounts.google.com"), true);
  assert.equal(isValidOIDCIssuerURL("http://accounts.google.com"), false);
  assert.equal(isValidOIDCIssuerURL("https://localhost/oidc"), false);
  assert.equal(isValidOIDCIssuerURL("https://127.0.0.1/oidc"), false);
  assert.equal(isValidOIDCIssuerURL("https://10.0.0.1/oidc"), false);
  assert.equal(isValidOIDCIssuerURL("https://100.64.0.1/oidc"), false);
  assert.equal(isValidOIDCIssuerURL("https://[::ffff:127.0.0.1]/oidc"), false);
  assert.equal(isValidOIDCIssuerURL("https://0x7f000001/oidc"), false);

  assert.equal(isAmbiguousIPv4LiteralHost("0177.0.0.1"), true);
  assert.equal(isAmbiguousIPv4LiteralHost("2130706433"), true);
  assert.equal(isAmbiguousIPv4LiteralHost("1.1.1.1"), false);

  assert.equal(isValidHTTPURL("https://example.com"), true);
  assert.equal(isValidHTTPURL("file:///etc/passwd"), false);
  assert.equal(isLoopbackAgentHost("http://127.0.0.1:25012"), true);
  assert.equal(isLoopbackAgentHost("http://localhost:25012"), true);
  assert.equal(isLoopbackAgentHost("https://monitor.example.com"), false);
});

test("clipLatencySpikes clips isolated upward spikes while preserving sustained elevation and gaps", () => {
  const withSpike = [20, 21, 19, 20, 320, 21, 20, 19, 20];
  const clipped = clipLatencySpikes(withSpike);
  assert.equal(clipped.raw.get(4), 320);
  assert.ok((clipped.series[4] ?? 999) < 25, "isolated spike should clip back near median");

  // Sustained shift should NOT be clipped away
  const sustained = [20, 20, 20, 180, 182, 179, 181, 180, 178];
  const sustainedRes = clipLatencySpikes(sustained);
  assert.equal(sustainedRes.series[5], 179);

  // Gap interpolation fills small gaps and preserves large outages
  const times = [0, 60, 120, 180, 1200, 1260];
  const values = [10, null, 20, null, 30, 32];
  const interpolated = interpolateLatencyGaps(values, times, { maxGapSec: 200 });
  assert.equal(interpolated[1], 15);
  assert.equal(interpolated[3], null);

  const chart = buildProbeChartSeries(
    {
      "CF DNS": {
        times: [100, 160, 220, 280, 340, 400, 460],
        latency: [10, 11, 10, 240, 11, 10, 10],
        loss: [0, 0, 0, 0, 0, 0, 0],
        last_at: 460,
        min_interval_sec: 60,
      },
    },
    { clipSpikes: true },
  );
  assert.equal(chart.points.length, 7);
  assert.equal(chart.series.length, 1);
  assert.equal(chart.series[0].clippedCount, 1);
});

test("alert rule Mbps <-> B/s conversions and draft validations match backend semantics", () => {
  assert.equal(alertInputToThreshold("net_in", 100), 100 * MBPS_TO_BYTES_PER_SEC);
  assert.equal(alertThresholdToInput("net_out", 12_500_000), "100");
  assert.equal(alertInputToThreshold("cpu", 90), 90);
  assert.equal(alertThresholdToInput("cpu", 90), "90");

  const draft = makeRuleDraft({
    id: "r_bw",
    name: "High Egress",
    metric: "net_out",
    op: "gt",
    threshold: 25_000_000,
    duration_sec: 300,
    scope: { mode: "all" },
  });
  assert.equal(draft.threshold, "200");
  assert.match(ruleConditionText(draft, "en-US"), /200 Mbps/);
  const payload = buildRulePayload(draft);
  assert.equal(payload.threshold, 25_000_000);

  const badProbeRule = makeRuleDraft({
    name: "",
    metric: "probe_latency",
    threshold: -1,
    scope: { mode: "include", nodes: [], groups: [] },
  });
  badProbeRule.threshold = "abc";
  const errors = validateRuleDraft(badProbeRule);
  assert.ok(errors.name);
  assert.ok(errors.threshold);
  assert.ok(errors.probe);
  assert.ok(errors.scope);
});

test("secret redaction, channel secrets_clear, and import recovery inspection", () => {
  const rawObj = {
    admin_user: "admin",
    admin_pass: "s3cr3t!",
    agent_token: "tok_abc",
    ai_settings: { openai: { api_key: "sk-1234", base_url: "https://api.openai.com/v1" } },
    notify_channels: [{ id: "ch_1", secrets: { bot_token: "123:xyz" }, secrets_set: { bot_token: true } }],
  };
  const redacted = redactSecretsInObject(rawObj);
  assert.equal(redacted.admin_pass, "[REDACTED]");
  assert.equal(redacted.agent_token, "[REDACTED]");
  assert.equal(redacted.ai_settings.openai.api_key, "[REDACTED]");
  assert.equal(redacted.ai_settings.openai.base_url, "https://api.openai.com/v1");
  assert.equal("secrets" in redacted.notify_channels[0], false);
  // Original untouched
  assert.equal(rawObj.admin_pass, "s3cr3t!");

  let chDraft = makeChannelDraft({
    id: "ch_fs",
    type: "feishu",
    name: "Feishu Ops",
    secrets_set: { webhook: true, sign_secret: true },
  });
  chDraft = toggleChannelSecretClear(chDraft, "sign_secret");
  const built = buildChannelPayload(chDraft);
  assert.deepEqual(built.secrets_clear, ["sign_secret"]);
  assert.deepEqual(validateChannelDraft(chDraft), {});

  const recovery = inspectImportedSecretsRecovery({
    notify_channels: [{ type: "telegram", config: { chat_ids: "1" }, secrets_set: { bot_token: false } }],
    admin_auth: { github: { enabled: false, client_id: "Iv1.123" } },
    ai_settings: { openai: { api_key_set: false, model: "gpt-4.1-mini" } },
  });
  assert.equal(recovery.missingChannelCount, 1);
  assert.deepEqual(recovery.disabledOAuthProviders, ["GitHub OAuth"]);
  assert.equal(recovery.missingAIProviderCount, 1);
  assert.equal(hasImportedSecretsRecovery(recovery), true);
  assert.match(missingSecretChannelsNotice({ notify_channels: [{ type: "slack", secrets_set: { webhook: false } }] }), /1 个通知渠道/);
});

test("i18n zh-CN and en-US dictionaries have 100% key and placeholder parity", () => {
  const zhKeys = Object.keys(zhCN).sort();
  const enKeys = Object.keys(enUS).sort();
  assert.deepEqual(zhKeys, enKeys, "zh-CN and en-US must declare identical key sets");

  const placeholderRe = /\{[a-zA-Z0-9_]+\}/g;
  for (const key of zhKeys) {
    const zhVal = zhCN[key];
    const enVal = enUS[key];
    assert.ok(typeof zhVal === "string" && zhVal.trim().length > 0, `Empty zh-CN value for ${key}`);
    assert.ok(typeof enVal === "string" && enVal.trim().length > 0, `Empty en-US value for ${key}`);
    const zhVars = Array.from(new Set(zhVal.match(placeholderRe) || [])).sort();
    const enVars = Array.from(new Set(enVal.match(placeholderRe) || [])).sort();
    assert.deepEqual(zhVars, enVars, `Placeholder mismatch for key "${key}"`);
  }
});

test("mergeNodeDelta and agent install command builders behave safely", () => {
  const merged = mergeNodeDelta(null, {
    type: "node_delta",
    generated_at: 1000,
    node: {
      status: "online",
      last_seen: 999,
      alert_enabled: true,
      agent_update_supported: true,
      stats: {
        node_id: "node-1",
        node_name: "node-1",
        hostname: "h1",
        uptime_sec: 10,
        timestamp: 1000,
        cpu: { usage_percent: 12, load1: 0.1, load5: 0.1, load15: 0.1 },
        memory: { total: 100, used: 50, free: 50, used_percent: 50 },
        disk: [],
        disk_io: { read_bytes: 0, write_bytes: 0, read_bytes_per_sec: 0, write_bytes_per_sec: 0 },
        network: { bytes_sent: 0, bytes_recv: 0, tx_bytes_per_sec: 0, rx_bytes_per_sec: 0 },
      },
    },
  });
  assert.equal(merged.nodes.length, 1);
  assert.equal(merged.nodes[0].stats.node_id, "node-1");

  const unixCmd = buildAgentInstallCommand("https://m.example.com", "tok'123", "n1");
  assert.match(unixCmd, /raw\.githubusercontent\.com\/retvyn\/Vitals\/main\/scripts\/one-click\.sh/);
  assert.doesNotMatch(unixCmd, /--mirror/);
  assert.match(unixCmd, /'tok'\\''123'/);
  const winCmd = buildAgentWindowsInstallCommand("https://m.example.com", "tok'123", "n1");
  assert.match(winCmd, /if \(\[Net\.ServicePointManager\]::SecurityProtocol -ne 0\)/);
  assert.match(winCmd, /raw\.githubusercontent\.com\/retvyn\/Vitals\/main\/scripts\/one-click\.ps1/);
  assert.doesNotMatch(winCmd, /-Mirror/);
  assert.match(winCmd, /-AgentToken 'tok''123'/);
  const dockerCmd = buildAgentDockerCommand("https://m.example.com", "tok'123", "n1");
  const dockerLines = dockerCmd.split(" \\\n  ");
  assert.deepEqual(dockerLines, [
    "docker run -d",
    "--name vitals-agent",
    "--restart always",
    "--network host",
    "--pid host",
    "-v /:/host:ro,rslave",
    "-v /proc:/host/proc:ro",
    "-v /sys:/host/sys:ro",
    "-v /etc:/host/etc:ro",
    "-e VITALS_SERVER_URL='https://m.example.com'",
    "-e VITALS_AGENT_TOKEN='tok'\\''123'",
    "-e VITALS_NODE_ID='n1'",
    "ghcr.io/retvyn/vitals-agent:latest",
  ]);
  for (const line of dockerLines) {
    assert.ok((line.match(/-v /g) || []).length <= 1, `docker line should have at most one -v mount: ${line}`);
  }
  assert.doesNotMatch(dockerCmd, /--read-only/);

  // New probe items default to not auto-dispatched (scope = undefined) and match 0 auto-scoped nodes.
  const newProbeForm = toProbeFormState();
  assert.equal(newProbeForm.scope, undefined);
  const validatedProbe = validateProbeForm(
    { ...newProbeForm, name: "CF DNS", host: "1.1.1.1" },
    "zh-CN",
  );
  assert.equal(validatedProbe.ok, true);
  if (validatedProbe.ok) {
    assert.equal(validatedProbe.item.scope, undefined);
    const counts = countMatchedNodes(validatedProbe.item, merged.nodes);
    assert.deepEqual(counts, { total: 0, scoped: 0, manual: 0 });
  }
});

test("public homepage title/subtitle helpers and footer GitHub URL resolve cleanly", () => {
  assert.equal(VITALS_GITHUB_URL, "https://github.com/retvyn/Vitals");
  assert.equal(resolvePublicHomeTitle(undefined), "Vitals");
  assert.equal(resolvePublicHomeTitle({ site_title: "Site Name", home_title: "" }), "Site Name");
  assert.equal(resolvePublicHomeTitle({ site_title: "Site Name", home_title: "Vitals Edge" }), "Vitals Edge");
  assert.equal(resolvePublicHomeSubtitle("主机监控", "zh-CN"), "主机监控");
  assert.equal(resolvePublicHomeSubtitle("主机监控", "en-US"), "Server Monitor");
  assert.equal(resolvePublicHomeSubtitle("", "en-US"), "Server Monitor");
  assert.equal(resolvePublicHomeSubtitle("全球边缘节点", "zh-CN"), "全球边缘节点");
  assert.equal(resolvePublicHomeSubtitle("全球边缘节点", "en-US"), "全球边缘节点");
});

test("entry HTML files avoid inline scripts and theme-boot.js resolves theme and locale safely", () => {
  const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  for (const rel of ["index.html", "admin/index.html"]) {
    const html = fs.readFileSync(path.join(webRoot, rel), "utf8");
    const scriptTags = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    assert.ok(scriptTags.length >= 2, `${rel} should include external boot and entry script tags`);
    for (const [, attrs, body] of scriptTags) {
      assert.match(attrs, /\bsrc="/, `${rel} <script> tags must reference external src`);
      assert.equal(body.trim(), "", `${rel} must not contain inline <script> body`);
    }
    assert.match(html, /<script\s+src="\.\.?\/assets\/theme-boot\.js"><\/script>/, `${rel} must load external theme-boot.js`);
  }

  const bootSrc = fs.readFileSync(path.join(webRoot, "public", "assets", "theme-boot.js"), "utf8");
  assert.ok(bootSrc.length > 0 && bootSrc.length < 1024, "theme-boot.js should stay small and non-empty");

  const runBoot = ({ storedMode, prefersDark, isAdmin, locale }) => {
    const storage = new Map();
    if (storedMode !== undefined) storage.set("vitals_geist_theme", storedMode);
    if (locale !== undefined) {
      storage.set(isAdmin ? "vitals_admin_locale" : "vitals_public_locale", locale);
    }
    const classes = new Set();
    const attrs = new Map();
    const root = {
      lang: "zh-CN",
      classList: {
        toggle(name, force) {
          if (force) classes.add(name);
          else classes.delete(name);
        },
      },
      setAttribute(k, v) {
        attrs.set(k, v);
      },
    };
    const themeMeta = { content: "#fafafa", setAttribute(_k, v) { this.content = v; } };
    const sandbox = {
      localStorage: { getItem: (k) => (storage.has(k) ? storage.get(k) : null) },
      window: { matchMedia: () => ({ matches: Boolean(prefersDark) }) },
      document: {
        documentElement: root,
        querySelector: (sel) => {
          if (sel === 'meta[name="theme-color"]') return themeMeta;
          if (sel === 'meta[name="vitals-admin-entry"]') return isAdmin ? {} : null;
          return null;
        },
      },
    };
    vm.runInNewContext(bootSrc, sandbox, { filename: "theme-boot.js" });
    return {
      dark: classes.has("dark"),
      theme: attrs.get("data-theme"),
      mode: attrs.get("data-theme-mode"),
      themeColor: themeMeta.content,
      lang: root.lang,
    };
  };

  assert.deepEqual(
    runBoot({ storedMode: undefined, prefersDark: true, isAdmin: false, locale: undefined }),
    { dark: false, theme: "light", mode: "light", themeColor: "#fafafa", lang: "zh-CN" },
  );
  assert.deepEqual(
    runBoot({ storedMode: "dark", prefersDark: false, isAdmin: false, locale: "en-US" }),
    { dark: true, theme: "dark", mode: "dark", themeColor: "#0a0a0a", lang: "en-US" },
  );
  assert.deepEqual(
    runBoot({ storedMode: "auto", prefersDark: true, isAdmin: true, locale: "en" }),
    { dark: true, theme: "dark", mode: "auto", themeColor: "#0a0a0a", lang: "en-US" },
  );
  assert.deepEqual(
    runBoot({ storedMode: "auto", prefersDark: false, isAdmin: true, locale: "zh" }),
    { dark: false, theme: "light", mode: "auto", themeColor: "#fafafa", lang: "zh-CN" },
  );
});

test("every TypeScript module in src/ is reachable from public/admin entrypoints or tests", () => {
  const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const srcRoot = path.join(webRoot, "src");

  const collectTSFiles = (dir, out = []) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        collectTSFiles(full, out);
      } else if (
        (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) &&
        !entry.name.endsWith(".d.ts")
      ) {
        out.push(path.resolve(full));
      }
    }
    return out;
  };

  const resolveLocalImport = (fromFile, spec) => {
    let base;
    if (spec.startsWith("@/")) {
      base = path.join(srcRoot, spec.slice(2));
    } else if (spec.startsWith("/src/")) {
      base = path.join(webRoot, spec.slice(1));
    } else if (spec.startsWith("./") || spec.startsWith("../")) {
      base = path.resolve(path.dirname(fromFile), spec);
    } else {
      return null;
    }
    const candidates = [
      base,
      `${base}.ts`,
      `${base}.tsx`,
      path.join(base, "index.ts"),
      path.join(base, "index.tsx"),
    ];
    for (const cand of candidates) {
      if (fs.existsSync(cand) && fs.statSync(cand).isFile()) {
        return path.resolve(cand);
      }
    }
    return null;
  };

  const importRe = /(?:(?:from|import)\s+["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\))/g;
  const scriptSrcRe = /<script\b[^>]*\bsrc=["']([^"']+)["']/g;

  const reachable = new Set();
  const queue = [];
  const enqueue = (filePath) => {
    const resolved = path.resolve(filePath);
    if (!reachable.has(resolved)) {
      reachable.add(resolved);
      queue.push(resolved);
    }
  };

  for (const htmlFile of [path.join(webRoot, "index.html"), path.join(webRoot, "admin/index.html")]) {
    const html = fs.readFileSync(htmlFile, "utf8");
    for (const m of html.matchAll(scriptSrcRe)) {
      const target = resolveLocalImport(htmlFile, m[1]);
      if (target) enqueue(target);
    }
  }
  const testsDir = path.join(webRoot, "tests");
  for (const name of fs.readdirSync(testsDir)) {
    if (name.endsWith(".mjs")) {
      enqueue(path.join(testsDir, name));
    }
  }

  while (queue.length > 0) {
    const cur = queue.shift();
    const content = fs.readFileSync(cur, "utf8");
    for (const m of content.matchAll(importRe)) {
      const spec = m[1] || m[2];
      const target = resolveLocalImport(cur, spec);
      if (target) enqueue(target);
    }
  }

  const allSrcFiles = collectTSFiles(srcRoot);
  const deadFiles = allSrcFiles
    .filter((f) => !reachable.has(f))
    .map((f) => path.relative(webRoot, f))
    .sort();

  assert.deepEqual(
    deadFiles,
    [],
    `Unreferenced TypeScript modules found in internal/server/web/src/: ${deadFiles.join(", ")}`,
  );
});

test("v0.0.3: mergeProbeHistoryWithLive appends live samples and enforces range window", () => {
  const merged = mergeProbeHistoryWithLive(
    {
      Cloudflare: {
        times: [1000, 1005],
        latency: [10, 11],
        loss: [0, 0],
        last_at: 1005,
        min_interval_sec: 5,
      },
    },
    {
      Cloudflare: [
        { time: 1000, latency: 99, loss: 0 }, // older than history -> ignored
        { time: 1005, latency: 12, loss: 0 }, // same ts -> updated in place
        { time: 1010, latency: 14, loss: 0 }, // newer -> appended
      ],
      FreshProbe: [{ time: 1010, latency: 22, loss: 0 }],
    },
    "1h",
  );
  assert.deepEqual(merged.Cloudflare.times, [1000, 1005, 1010]);
  assert.deepEqual(merged.Cloudflare.latency, [10, 12, 14]);
  assert.deepEqual(merged.FreshProbe.times, [1010]);
  assert.deepEqual(merged.FreshProbe.latency, [22]);

  // Sliding window pruning (1h = 3600s)
  const pruned = mergeProbeHistoryWithLive(
    {
      P1: { times: [100, 3800], latency: [10, 20], loss: [0, 0], last_at: 3800 },
    },
    { P1: [{ time: 3900, latency: 25, loss: 0 }] },
    "1h",
  );
  assert.deepEqual(pruned.P1.times, [3800, 3900]);
});

test("v0.0.3: public URL fallback priority, IPv6 URL normalization, and CN -> CHN region mapping", () => {
  assert.equal(normalizeHTTPURLInput("http://240e:390:100::1:25012"), "http://[240e:390:100::1]:25012");
  assert.equal(normalizeHTTPURLInput("https://2001:db8::1"), "https://[2001:db8::1]");
  assert.equal(validateAgentEndpointInput("http://240e:390:100::1:25012"), null);
  assert.equal(validatePublicSiteURLInput("https://status.example.com"), null);
  assert.equal(validatePublicSiteURLInput("http://240e:390:100::1:25013"), null);
  assert.notEqual(validatePublicSiteURLInput("javascript:alert(1)"), null);
  assert.notEqual(validatePublicSiteURLInput("https://status.example.com?a=1"), null);

  assert.equal(resolvePublicMonitorURL(null), "/");
  assert.equal(
    resolvePublicMonitorURL({ agent_endpoint: "https://agent.example.com:25013" }),
    "https://agent.example.com:25013",
  );
  assert.equal(
    resolvePublicMonitorURL({
      public_url: "https://status.example.com",
      agent_endpoint: "https://agent.example.com:25013",
    }),
    "https://status.example.com",
  );
  assert.equal(resolvePublicMonitorURL({ public_url: "javascript:alert(1)" }), "/");

  // Explicit region CN must resolve to China (CHN), even if hostname contains "sha"
  const geo = resolveNodeGeo({
    status: "online",
    last_seen: 1000,
    alert_enabled: true,
    agent_update_supported: true,
    region: "CN",
    stats: {
      node_id: "cn-sha-01",
      node_name: "shanghai-edge",
      hostname: "sha-node",
      uptime_sec: 100,
      timestamp: 1000,
      cpu: { usage_percent: 1, load1: 0, load5: 0, load15: 0 },
      memory: { total: 1, used: 1, free: 0, used_percent: 100 },
      disk: [],
      disk_io: { read_bytes: 0, write_bytes: 0, read_bytes_per_sec: 0, write_bytes_per_sec: 0 },
      network: { bytes_sent: 0, bytes_recv: 0, tx_bytes_per_sec: 0, rx_bytes_per_sec: 0 },
    },
  });
  assert.equal(geo.iso, "CN");
  assert.equal(geo.city, "China");
});

test("DataTable pagination stays on page 2 across live telemetry updates and clamps/resets safely", async () => {
  const makeNodes = (count, cpuBase = 10) =>
    Array.from({ length: count }, (_, idx) => ({
      id: `node-${idx}`,
      cpu: cpuBase + idx,
    }));

  const columns = [
    { id: "id", accessorKey: "id" },
    { id: "cpu", accessorKey: "cpu" },
  ];

  let pagination = { pageIndex: 0, pageSize: 20 };
  const updatePagination = (updater) => {
    pagination = typeof updater === "function" ? updater(pagination) : updater;
    table.setOptions((prev) => ({
      ...prev,
      state: {
        ...prev.state,
        pagination,
      },
    }));
  };

  const table = createTable({
    data: makeNodes(25, 10),
    columns,
    getRowId: (row) => row.id,
    ...resolveDataTablePaginationOptions(true),
    state: {
      pagination,
    },
    onStateChange: () => {},
    onPaginationChange: updatePagination,
    renderFallbackValue: null,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  // Initial mount reads row model and registers TanStack Table's internal reset hook.
  assert.equal(table.getRowModel().rows.length, 20);
  await Promise.resolve();

  // Navigate to page 2 (nodes 20..24).
  table.nextPage();
  assert.equal(pagination.pageIndex, 1);
  assert.deepEqual(
    table.getRowModel().rows.map((r) => r.id),
    ["node-20", "node-21", "node-22", "node-23", "node-24"],
  );

  // Simulate multiple live WebSocket node_delta frames producing fresh data array references.
  for (let tick = 1; tick <= 5; tick += 1) {
    table.setOptions((prev) => ({
      ...prev,
      data: makeNodes(25, 10 + tick),
    }));
    const pageRows = table.getRowModel().rows;
    await Promise.resolve();
    assert.equal(pagination.pageIndex, 1, `pageIndex should stay on page 2 after live tick ${tick}`);
    assert.deepEqual(
      pageRows.map((r) => r.id),
      ["node-20", "node-21", "node-22", "node-23", "node-24"],
    );
  }

  // Verify pagination reset token stays stable without filter/sort changes and changes on any reset input.
  const baseToken = buildPaginationResetToken({
    enablePagination: true,
    pageSize: 20,
    globalFilter: "",
    sorting: [],
    paginationResetKey: "all\0__all__\0",
  });
  assert.equal(
    buildPaginationResetToken({
      enablePagination: true,
      pageSize: 20,
      globalFilter: "",
      sorting: [],
      paginationResetKey: "all\0__all__\0",
    }),
    baseToken,
  );
  assert.notEqual(
    buildPaginationResetToken({
      enablePagination: true,
      pageSize: 20,
      globalFilter: "",
      sorting: [],
      paginationResetKey: "offline\0__all__\0",
    }),
    baseToken,
  );
  assert.notEqual(
    buildPaginationResetToken({
      enablePagination: true,
      pageSize: 20,
      globalFilter: "hk",
      sorting: [],
      paginationResetKey: "all\0__all__\0",
    }),
    baseToken,
  );
  assert.notEqual(
    buildPaginationResetToken({
      enablePagination: true,
      pageSize: 20,
      globalFilter: "",
      sorting: [{ id: "cpu", desc: true }],
      paginationResetKey: "all\0__all__\0",
    }),
    baseToken,
  );
  assert.notEqual(
    buildPaginationResetToken({
      enablePagination: true,
      pageSize: 50,
      globalFilter: "",
      sorting: [],
      paginationResetKey: "all\0__all__\0",
    }),
    baseToken,
  );
  assert.notEqual(
    buildPaginationResetToken({
      enablePagination: false,
      pageSize: 20,
      globalFilter: "",
      sorting: [],
      paginationResetKey: "all\0__all__\0",
    }),
    baseToken,
  );

  // Verify out-of-bounds clamping preserves object identity when valid and clamps when rows shrink.
  assert.equal(computeMaxPageIndex(25, 20), 1);
  assert.equal(computeMaxPageIndex(20, 20), 0);
  assert.equal(computeMaxPageIndex(0, 20), 0);

  const page2State = { pageIndex: 1, pageSize: 20 };
  assert.equal(clampPaginationState(page2State, 25, 20), page2State);
  assert.deepEqual(clampPaginationState(page2State, 20, 20), { pageIndex: 0, pageSize: 20 });
  assert.deepEqual(clampPaginationState(page2State, 0, 20), { pageIndex: 0, pageSize: 20 });

  // Verify disabling pagination dynamically on the same table instance does not truncate rows to 10.
  pagination = { pageIndex: 0, pageSize: 20 };
  table.setOptions((prev) => ({
    ...prev,
    data: makeNodes(15, 30),
    ...resolveDataTablePaginationOptions(false),
    state: {
      ...prev.state,
      pagination,
    },
  }));
  assert.equal(table.getRowModel().rows.length, 15);
});

test("public NodeCompactTable disables pagination and shows all nodes directly", () => {
  const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const tableSrc = fs.readFileSync(
    path.join(webRoot, "src/features/public/NodeCompactTable.tsx"),
    "utf8",
  );
  assert.match(tableSrc, /enablePagination=\{false\}/);
  assert.doesNotMatch(tableSrc, /\bpageSize=\{25\}/);
  assert.doesNotMatch(tableSrc, /\bChevronRight\b/);
  assert.doesNotMatch(tableSrc, /id:\s*"open"/);
  const updateTabSrc = fs.readFileSync(
    path.join(webRoot, "src/features/admin/fleet/servers/NodeUpdateDangerTab.tsx"),
    "utf8",
  );
  assert.match(updateTabSrc, /case "windows":/);
  const nodeMetaSrc = fs.readFileSync(
    path.join(webRoot, "src/features/admin/fleet/servers/node-meta-utils.ts"),
    "utf8",
  );
  assert.match(nodeMetaSrc, /export function localizeAgentUpdateMessage/);
  assert.match(nodeMetaSrc, /未找到当前节点平台/);
  assert.match(nodeMetaSrc, /更新任务超过 1 小时未完成，已自动收口/);
  for (const rel of [
    "src/features/admin/fleet/servers/NodeEditorSheet.tsx",
    "src/features/admin/fleet/servers/index.tsx",
  ]) {
    const src = fs.readFileSync(path.join(webRoot, rel), "utf8");
    assert.match(src, /localizeAgentUpdateMessage\(info\.message/);
  }
  assert.deepEqual(resolveDataTablePaginationOptions(false), {
    manualPagination: true,
    autoResetPageIndex: false,
  });

  const allNodes = Array.from({ length: 65 }, (_, i) => ({
    id: `pub-${String(i + 1).padStart(2, "0")}`,
  }));
  const table = createTable({
    data: allNodes,
    columns: [{ accessorKey: "id", header: "ID" }],
    state: { pagination: { pageIndex: 0, pageSize: 20 } },
    onStateChange: () => {},
    renderFallbackValue: null,
    getCoreRowModel: getCoreRowModel(),
    ...resolveDataTablePaginationOptions(false),
  });
  assert.equal(table.getRowModel().rows.length, 65);
});

test("oscilloscope protects against probe named 'time' and maps uneven timestamps proportionally", () => {
  const chart = buildProbeChartSeries({
    time: {
      times: [1000, 1060, 2000],
      latency: [12.5, 14.0, 20.0],
      loss: [0, 0, 0],
      last_at: 2000,
      min_interval_sec: 60,
    },
  });
  assert.equal(chart.series.length, 1);
  assert.equal(chart.series[0].label, "time");
  assert.equal(chart.series[0].key, toProbeSeriesKey("time"));
  assert.equal(chart.points[0].time, 1000);
  assert.equal(chart.points[1].time, 1060);
  assert.equal(chart.points[2].time, 2000);
  assert.equal(chart.points[0][chart.series[0].key], 12.5);

  // Middle point at t=1060 sits at 6% of [1000, 2000], not 50%.
  assert.ok(Math.abs(computeOscPointFrac(chart.points, 1) - 0.06) < 1e-6);
  assert.equal(findNearestOscPointIndex(chart.points, 0.05), 1);
  assert.equal(findNearestOscPointIndex(chart.points, 0.8), 2);
});

test("filterNodesBySearch indexes public_ipv6, legacy group, and tags", () => {
  const nodes = [
    {
      status: "online",
      alias: "Edge Alpha",
      group: "LegacyGroup",
      tags: ["EdgeTag"],
      stats: {
        node_id: "n-v6",
        hostname: "alpha.internal",
        public_ipv6: "2001:db8:abcd::42",
      },
    },
  ];
  assert.equal(filterNodesBySearch(nodes, "2001:db8:abcd::42").length, 1);
  assert.equal(filterNodesBySearch(nodes, "2001:db8:abcd::42", { includePublicIPs: false }).length, 0);
  assert.equal(filterNodesBySearch(nodes, "alpha.internal").length, 1);
  assert.equal(filterNodesBySearch(nodes, "alpha.internal", { includePublicIPs: false }).length, 0);
  assert.equal(resolveNodeIdentitySummary(nodes[0]), "n-v6 / alpha.internal / 2001:db8:abcd::42");
  assert.equal(
    resolveNodeIdentitySummary({
      status: "online",
      stats: { node_id: "same-host", hostname: "same-host", public_ipv4: "198.51.100.7" },
    }),
    "same-host / 198.51.100.7",
  );
  assert.equal(filterNodesBySearch(nodes, "legacygroup").length, 1);
  assert.equal(filterNodesBySearch(nodes, "edgetag").length, 1);
  assert.equal(filterNodesBySearch(nodes, "nonexistent").length, 0);
  assert.equal(normalizePublicIconURL("https://cdn.example.com/icon.svg"), "https://cdn.example.com/icon.svg");
  assert.equal(normalizePublicIconURL("/assets/icon.svg"), "/assets/icon.svg");
  assert.equal(normalizePublicIconURL("assets/logo.png"), "assets/logo.png");
  assert.equal(normalizePublicIconURL("http:evil.com"), "");
  assert.equal(normalizePublicIconURL("http://[bad"), "");
  assert.equal(normalizePublicIconURL("javascript:alert(1)"), "");
  assert.equal(normalizePublicIconURL("//evil.example.com/icon.svg"), "");
  assert.equal(resolvePublicMonitorURL({ public_url: "assets/logo.png" }), "/");
  assert.equal(resolvePublicMonitorURL({ public_url: "http:evil.com" }), "/");
  assert.equal(resolvePublicMonitorURL({ public_url: "http://[bad" }), "/");
});

test("public storage search redacts mountpoints, devices, and path-like disk names; hidden_disks helpers normalize and expand wildcards", () => {
  const nodes = [
    {
      status: "online",
      alias: "NAS Host",
      stats: {
        node_id: "n-nas",
        hostname: "nas.internal",
        disk: [
          {
            device: "/dev/mapper/vg-secret",
            mountpoint: "/mnt/secret-nas",
            fstype: "zfs",
            total: 1000,
            used: 400,
          },
        ],
        disk_details: [
          { name: "nvme0n1", model: "Samsung 990 Pro", type: "NVMe" },
          { name: "/mnt/private-share", model: "10.0.0.10:/volume1/media", type: "Network" },
          { name: "/mnt/s3", model: "rclone-s3:prod-backups", type: "Cloud" },
          { name: "Z:", model: "\\\\10.0.0.10\\private · Vault · NTFS", type: "Network" },
          { name: "dav", model: "https://dav.internal/secret", type: "FUSE" },
          { name: "Y:", model: "Synology Vault", type: "Network" },
        ],
      },
    },
  ];

  // Admin search (includePublicIPs=true default) still indexes mountpoints/devices/paths/remote models.
  assert.equal(filterNodesBySearch(nodes, "/mnt/secret-nas").length, 1);
  assert.equal(filterNodesBySearch(nodes, "vg-secret").length, 1);
  assert.equal(filterNodesBySearch(nodes, "zfs").length, 1);
  assert.equal(filterNodesBySearch(nodes, "/mnt/private-share").length, 1);
  assert.equal(filterNodesBySearch(nodes, "volume1/media").length, 1);
  assert.equal(filterNodesBySearch(nodes, "prod-backups").length, 1);

  // Public search (includePublicIPs=false) excludes mountpoints, devices, fstypes, path-like names, and remote models.
  assert.equal(filterNodesBySearch(nodes, "/mnt/secret-nas", { includePublicIPs: false }).length, 0);
  assert.equal(filterNodesBySearch(nodes, "vg-secret", { includePublicIPs: false }).length, 0);
  assert.equal(filterNodesBySearch(nodes, "zfs", { includePublicIPs: false }).length, 0);
  assert.equal(filterNodesBySearch(nodes, "/mnt/private-share", { includePublicIPs: false }).length, 0);
  assert.equal(filterNodesBySearch(nodes, "z:", { includePublicIPs: false }).length, 0);
  assert.equal(filterNodesBySearch(nodes, "volume1/media", { includePublicIPs: false }).length, 0);
  assert.equal(filterNodesBySearch(nodes, "prod-backups", { includePublicIPs: false }).length, 0);
  assert.equal(filterNodesBySearch(nodes, "10.0.0.10", { includePublicIPs: false }).length, 0);
  assert.equal(filterNodesBySearch(nodes, "dav.internal", { includePublicIPs: false }).length, 0);

  // Public search still matches safe disk names, clean models, and types.
  assert.equal(filterNodesBySearch(nodes, "nvme0n1", { includePublicIPs: false }).length, 1);
  assert.equal(filterNodesBySearch(nodes, "Samsung 990", { includePublicIPs: false }).length, 1);
  assert.equal(filterNodesBySearch(nodes, "Synology Vault", { includePublicIPs: false }).length, 1);
  assert.equal(filterNodesBySearch(nodes, "NVMe", { includePublicIPs: false }).length, 1);

  // isSensitivePublicDiskModel catches remote/path-like models while preserving clean hardware/volume labels.
  assert.equal(isSensitivePublicDiskModel("10.0.0.10:/volume1/media", "/mnt/media", "Network"), true);
  assert.equal(isSensitivePublicDiskModel("rclone-s3:prod-backups", "/mnt/s3", "Cloud"), true);
  assert.equal(isSensitivePublicDiskModel("\\\\10.0.0.10\\private · Vault · NTFS", "Z:", "Network"), true);
  assert.equal(isSensitivePublicDiskModel("https://dav.internal/secret", "dav", "FUSE"), true);
  assert.equal(isSensitivePublicDiskModel("//nas/share", "nas", "HDD"), true);
  assert.equal(isSensitivePublicDiskModel("/dev/mapper/vg0", "dm-0", "SSD"), true);
  assert.equal(isSensitivePublicDiskModel("Samsung 990 PRO", "nvme0n1", "NVMe"), false);
  assert.equal(isSensitivePublicDiskModel("Synology Vault", "Z:", "Network"), false);
  assert.equal(isSensitivePublicDiskModel("OpenList · NTFS", "Z:", "Network"), false);
  assert.equal(isSensitivePublicDiskModel("WD Red (SATA 6Gb/s)", "sda", "HDD"), false);

  // normalizeHiddenDisks trims, dedups, sorts deterministically, and caps at 128.
  assert.deepEqual(normalizeHiddenDisks([" sda ", "", "nvme0n1", "sda", "  "]), ["nvme0n1", "sda"]);
  const oversized = Array.from({ length: 150 }, (_, i) => `disk-${String(i).padStart(3, "0")}`);
  assert.equal(normalizeHiddenDisks(oversized).length, 128);

  // isDiskHiddenByList matches backend canonicalDiskMatchKey (wildcard, Windows drive/subpath, UNC, Unix path.Clean).
  assert.equal(isDiskHiddenByList("nvme0n1", ["*"]), true);
  assert.equal(isDiskHiddenByList("Z:", ["z:\\"]), true);
  assert.equal(isDiskHiddenByList("C:\\mount\\", ["c:/mount"]), true);
  assert.equal(isDiskHiddenByList("c:/a/./b/../mount/", ["C:\\A\\Mount\\"]), true);
  assert.equal(isDiskHiddenByList("\\\\NAS\\share\\", ["\\\\nas\\share"]), true);
  assert.equal(isDiskHiddenByList("/mnt/./nas/", ["/mnt/nas"]), true);
  assert.equal(isDiskHiddenByList("/mnt/a/../nas", ["/mnt/nas/"]), true);
  assert.equal(isDiskHiddenByList("nvme0n1", ["sda"]), false);

  // toggleHiddenDisk expands "*" to all OTHER disks and removes canonical matches cleanly.
  assert.deepEqual(toggleHiddenDisk(["*"], "sda", false, ["nvme0n1", "sda", "sdb"]), [
    "nvme0n1",
    "sdb",
  ]);
  assert.deepEqual(toggleHiddenDisk(["*"], "nvme0n1", false, ["nvme0n1"]), []);
  assert.deepEqual(toggleHiddenDisk(["z:"], "Z:\\", false, ["Z:\\", "C:\\"]), []);
  assert.deepEqual(toggleHiddenDisk(["c:/mount"], "C:\\mount\\", false, ["C:\\mount\\"]), []);
  assert.deepEqual(toggleHiddenDisk(["\\\\nas\\share"], "\\\\NAS\\share\\", false, ["\\\\NAS\\share\\"]), []);
  assert.deepEqual(toggleHiddenDisk(["/mnt/./nas/"], "/mnt/nas", false, ["/mnt/nas"]), []);
  assert.deepEqual(toggleHiddenDisk(["nvme0n1"], "sda", true, ["nvme0n1", "sda"]), [
    "nvme0n1",
    "sda",
  ]);

  // Verify public storage component removes mounted partitions and admin form wires hidden_disks.
  const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const storageSrc = fs.readFileSync(
    path.join(webRoot, "src/features/public/NodeStorageGpu.tsx"),
    "utf8",
  );
  assert.doesNotMatch(storageSrc, /public\.drawer\.partitions/);
  assert.doesNotMatch(storageSrc, /\bmountpoint\b/);
  assert.doesNotMatch(storageSrc, /\bfstype\b/);
  const formSrc = fs.readFileSync(
    path.join(webRoot, "src/features/admin/fleet/servers/node-form-utils.ts"),
    "utf8",
  );
  assert.match(formSrc, /hiddenDisks:\s*normalizeHiddenDisks\(node\.hidden_disks\)/);
  assert.match(formSrc, /hidden_disks:\s*normalizeHiddenDisks\(form\.hiddenDisks\)/);
});

test("one-click.sh parses top-level JSON fields, validates URLs, and round-trips special characters", () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
  const scriptPath = path.join(repoRoot, "scripts/one-click.sh");
  const multiJson = JSON.stringify(
    {
      body: 'Release notes with "tag_name": "v0.0.1"',
      assets: [{ name: "bin", tag_name: "v0.0.2" }],
      tag_name: "v1.4.2",
      error: 'bad "quote" \\ / & ok',
    },
    null,
    2,
  ).replace("&", "\\u0026");
  const confVal = 'a&b\\c"d$e`f';
  const out = execFileSync(
    "bash",
    [
      "-c",
      `
set -euo pipefail
source "$1"
tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT

printf '{"agent_token":"node-tok-42"}' > "$tmp"
[[ "$(read_json_string_field "$tmp" agent_token)" == "node-tok-42" ]]

printf '%s\n' "$TEST_MULTI_JSON" > "$tmp"
[[ "$(read_json_string_field "$tmp" tag_name)" == "v1.4.2" ]]
[[ "$(read_json_string_field "$tmp" error)" == "$TEST_WANT_ERR" ]]

[[ "$(normalize_server_url "  https://demo.demo.com/vitals/  ")" == "https://demo.demo.com/vitals" ]]
[[ "$(normalize_server_url "http://2001:db8::1:25012")" == "http://[2001:db8::1]:25012" ]]
validate_server_url "https://demo.demo.com"
validate_server_url "https://demo.demo.com/vitals"
if (validate_server_url "demo.demo.com:25012" 2>/dev/null); then exit 1; fi
if (validate_server_url "https://demo.demo.com?a=1" 2>/dev/null); then exit 1; fi
if (validate_server_url "https://user:pass@demo.demo.com" 2>/dev/null); then exit 1; fi

OS="linux"
write_conf "$tmp" "VAL=$TEST_CONF_VAL"
[[ "$(read_conf "$tmp" VAL)" == "$TEST_CONF_VAL" ]]
[[ "$(xml_escape "$TEST_XML_IN")" == "a&amp;b&lt;c&gt;&quot;d&apos;e" ]]
echo "OK"
      `,
      "_",
      scriptPath,
    ],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        VITALS_ONE_CLICK_SOURCE_ONLY: "1",
        TEST_MULTI_JSON: multiJson,
        TEST_WANT_ERR: 'bad "quote" \\ / & ok',
        TEST_CONF_VAL: confVal,
        TEST_XML_IN: `a&b<c>"d'e`,
      },
    },
  );
  assert.equal(out.trim(), "OK");
});

test("one-click.ps1 is pure ASCII, delimiter-balanced, and implements 3-tier TLS registration without bypassing cert trust", () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
  const ps1Path = path.join(repoRoot, "scripts/one-click.ps1");
  const rawBytes = fs.readFileSync(ps1Path);
  for (let i = 0; i < rawBytes.length; i += 1) {
    assert.ok(rawBytes[i] <= 127, `non-ASCII byte 0x${rawBytes[i].toString(16)} at offset ${i}`);
  }
  const src = rawBytes.toString("ascii");

  // Preserves SystemDefault (0) on startup and retries SystemDefault / Tls12|Tls13 on TLS channel errors.
  assert.match(src, /if \(\[int\]\[Net\.ServicePointManager\]::SecurityProtocol -ne 0\)/);
  assert.match(src, /SecureChannelFailure/);
  assert.match(src, /ReceiveFailure/);
  assert.match(src, /SendFailure/);
  assert.match(src, /UnknownError/);
  assert.match(src, /NameResolutionFailure/);
  assert.match(src, /TrustFailure/);
  assert.match(src, /Get-Command curl\.exe/);
  assert.match(src, /Resolve-NodeTokenViaAgentBinary/);
  assert.match(src, /-register -server-url/);
  assert.match(src, /Env:\\VITALS_AGENT_TOKEN/);
  assert.doesNotMatch(src, /-register[^\n]*-agent-token/);
  assert.match(src, /function Read-TextFileRaw/);
  assert.doesNotMatch(src, /\[string\]\(Get-Content\b[^\n]*\)\)?\.Trim\(/);

  // Must never bypass TLS certificate validation.
  assert.doesNotMatch(src, /ServerCertificateValidationCallback/);
  assert.doesNotMatch(src, /\bcurl\.exe\b[^\n]*\s(?:-k|--insecure)\b/);

  // Verify balanced braces/parens/brackets outside comments and single/double-quoted strings.
  const stack = [];
  const pairs = { "{": "}", "(": ")", "[": "]" };
  const closers = new Set(["}", ")", "]"]);
  let mode = "code"; // "code" | "single" | "double" | "comment"
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    const next = src[i + 1] || "";
    if (mode === "comment") {
      if (ch === "\n") mode = "code";
      continue;
    }
    if (mode === "single") {
      if (ch === "'" && next === "'") {
        i += 1;
      } else if (ch === "'") {
        mode = "code";
      }
      continue;
    }
    if (mode === "double") {
      if (ch === "`") {
        i += 1;
      } else if (ch === '"') {
        mode = "code";
      }
      continue;
    }
    if (ch === "#") {
      mode = "comment";
      continue;
    }
    if (ch === "'") {
      mode = "single";
      continue;
    }
    if (ch === '"') {
      mode = "double";
      continue;
    }
    if (ch in pairs) {
      stack.push(pairs[ch]);
    } else if (closers.has(ch)) {
      const want = stack.pop();
      assert.equal(ch, want, `unmatched delimiter '${ch}' at index ${i}`);
    }
  }
  assert.equal(mode, "code", `unterminated string/comment mode=${mode}`);
  assert.deepEqual(stack, [], `unclosed delimiters in one-click.ps1: ${stack.join(", ")}`);
});

test("every i18n key in zh-CN.ts and en-US.ts is referenced in src/", () => {
  const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const srcRoot = path.join(webRoot, "src");
  const i18nDir = path.join(srcRoot, "lib", "i18n");

  const sourceFiles = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (fullPath === i18nDir) continue;
        walk(fullPath);
      } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
        sourceFiles.push(fullPath);
      }
    }
  };
  walk(srcRoot);

  const combinedSrc = sourceFiles.map((file) => fs.readFileSync(file, "utf8")).join("\n");
  const unusedKeys = Object.keys(zhCN).filter(
    (key) => !combinedSrc.includes(`"${key}"`) && !combinedSrc.includes(`'${key}'`),
  );
  assert.deepEqual(unusedKeys, [], `unused i18n keys found: ${unusedKeys.join(", ")}`);
  assert.deepEqual(Object.keys(enUS).sort(), Object.keys(zhCN).sort());
});

test("every export in src/lib and src/components (excluding wire types) is referenced by a consumer", () => {
  const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const srcRoot = path.join(webRoot, "src");
  const testRoot = path.join(webRoot, "tests");

  const walk = (dir, exts, out = []) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath, exts, out);
      } else if (exts.some((ext) => entry.name.endsWith(ext))) {
        out.push(fullPath);
      }
    }
    return out;
  };

  const allFiles = [
    ...walk(srcRoot, [".ts", ".tsx"]),
    ...walk(testRoot, [".mjs", ".ts", ".tsx"]),
  ];
  const rawContents = new Map(allFiles.map((file) => [file, fs.readFileSync(file, "utf8")]));
  const stripCommentsAndImports = (src) =>
    src
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "")
      .replace(/^\s*export\s+(?:type\s+)?\{[^}]*\}(?:\s*from\s*["'][^"']+["'])?;?/gm, "")
      .replace(/^\s*import\s+(?:type\s+)?\{[^}]*\}\s*from\s*["'][^"']+["'];?/gm, "");
  const bodyContents = new Map(
    allFiles.map((file) => [file, stripCommentsAndImports(rawContents.get(file))]),
  );

  const extractExports = (src) => {
    const names = new Set();
    const clean = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    for (const m of clean.matchAll(
      /^\s*export\s+(?:declare\s+)?(?:async\s+)?(?:function|const|let|var|class|type|interface|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/gm,
    )) {
      names.add(m[1]);
    }
    for (const m of clean.matchAll(
      /^\s*export\s+(?:type\s+)?\{([^}]*)\}(?:\s*from\s*["'][^"']+["'])?/gm,
    )) {
      for (const part of m[1].split(",")) {
        const cleaned = part.trim().replace(/^type\s+/, "");
        if (!cleaned) continue;
        const asMatch = cleaned.match(
          /^[A-Za-z_$][A-Za-z0-9_$]*\s+as\s+([A-Za-z_$][A-Za-z0-9_$]*)$/,
        );
        names.add(asMatch ? asMatch[1] : cleaned);
      }
    }
    return [...names];
  };

  const wireTypesPattern = /\/src\/lib\/types(?:-(?:admin|telemetry))?\.ts$/;
  const targetFiles = [
    ...walk(path.join(srcRoot, "lib"), [".ts", ".tsx"]),
    ...walk(path.join(srcRoot, "components"), [".ts", ".tsx"]),
  ].filter((file) => !wireTypesPattern.test(file.replaceAll(path.sep, "/")));

  const unused = [];
  for (const file of targetFiles) {
    const exportedNames = extractExports(rawContents.get(file));
    for (const name of exportedNames) {
      const re = new RegExp(`\\b${name}\\b`);
      let referenced = false;
      for (const [otherFile, otherBody] of bodyContents.entries()) {
        if (otherFile === file) continue;
        if (re.test(otherBody)) {
          referenced = true;
          break;
        }
      }
      if (!referenced) {
        unused.push(`${path.relative(webRoot, file)}: ${name}`);
      }
    }
  }

  assert.deepEqual(unused, [], `unused exports found:\n${unused.join("\n")}`);
});

test("public showcase omits hostname/agent version/deploy mode, hides GPU tab when empty, uses fleet_summary for hero, and admin displays hostname", () => {
  const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const publicDir = path.join(webRoot, "src", "features", "public");
  for (const entry of fs.readdirSync(publicDir, { withFileTypes: true })) {
    if (!entry.isFile() || (!entry.name.endsWith(".ts") && !entry.name.endsWith(".tsx"))) {
      continue;
    }
    const content = fs.readFileSync(path.join(publicDir, entry.name), "utf8");
    assert.doesNotMatch(
      content,
      /\bhostname\b|\bagent_version\b|\bdeploy_mode\b|public\.drawer\.hostname|public\.drawer\.agentVersion/,
      `${entry.name} must not expose hostname, agent version, or deploy mode on public showcase`,
    );
  }

  const inspectorSrc = fs.readFileSync(path.join(publicDir, "NodeInspector.tsx"), "utf8");
  assert.match(inspectorSrc, /const hasGpu = \(node\.stats\.gpu\?\.length \?\? 0\) > 0/);
  assert.match(inspectorSrc, /tab === "silicon" && !hasGpu/);
  assert.match(inspectorSrc, /\{hasGpu \? \(\s*<TabsTrigger[\s\S]*?value="silicon"/);
  assert.match(inspectorSrc, /\{hasGpu \? \(\s*<TabsContent[\s\S]*?value="silicon"/);

  const publicAppSrc = fs.readFileSync(path.join(publicDir, "PublicMonitorApp.tsx"), "utf8");
  assert.match(publicAppSrc, /const fleetSummary = snapshot\?\.fleet_summary/);
  assert.match(publicAppSrc, /fleetSummaryToMetrics\(fleetSummary/);
  assert.match(publicAppSrc, /<PublicHeroCanvas[\s\S]*?metrics=\{heroMetrics\}/);
  assert.match(publicAppSrc, /<FleetToolbar[\s\S]*?offlineCount=\{groupMetrics\.offline\}/);

  const adminServersDir = path.join(webRoot, "src", "features", "admin", "fleet", "servers");
  const rowCellsSrc = fs.readFileSync(path.join(adminServersDir, "NodeRowCells.tsx"), "utf8");
  assert.match(rowCellsSrc, /node\.stats\.hostname\?\.trim\(\)/);
  const identityTabSrc = fs.readFileSync(path.join(adminServersDir, "NodeIdentityTab.tsx"), "utf8");
  assert.match(identityTabSrc, /t\("admin\.servers\.hostname"\)/);
  assert.match(identityTabSrc, /node\.stats\.hostname\?\.trim\(\)/);
});

test("admin logs includes clear action near copy and dashboard node preview centers table headers", () => {
  const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  assert.equal(zhCN["admin.dashboard.topNodes"], "节点预览");
  assert.equal(enUS["admin.dashboard.topNodes"], "Node Preview");

  const dashboardCardSrc = fs.readFileSync(
    path.join(webRoot, "src", "features", "admin", "dashboard", "AttentionNodesCard.tsx"),
    "utf8",
  );
  assert.match(dashboardCardSrc, /<DataTable[\s\S]*?\bcenterColumns\b/);

  const logsPageSrc = fs.readFileSync(
    path.join(webRoot, "src", "features", "admin", "logs", "index.tsx"),
    "utf8",
  );
  assert.match(logsPageSrc, /clearAdminLogs/);
  assert.match(
    logsPageSrc,
    /handleCopyFiltered\(\)[\s\S]*?<Button[\s\S]*?handleClearLogs\(\)[\s\S]*?t\("admin\.logs\.clear"\)/,
  );
});

test("oscilloscope renders square markers for single-value and isolated points and avoids duplicate X-axis ticks", () => {
  const fillRects = [];
  const strokeRects = [];
  const texts = [];
  let bezierCalls = 0;
  const mockCtx = {
    font: "",
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    lineJoin: "miter",
    lineCap: "butt",
    textAlign: "left",
    textBaseline: "top",
    clearRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    bezierCurveTo() {
      bezierCalls += 1;
    },
    closePath() {},
    stroke() {},
    fill() {},
    save() {},
    restore() {},
    setLineDash() {},
    fillRect(x, y, w, h) {
      fillRects.push({ x, y, w, h });
    },
    strokeRect(x, y, w, h) {
      strokeRects.push({ x, y, w, h });
    },
    fillText(text, x, y) {
      texts.push({ text: String(text), x, y });
    },
  };

  // Single-value dataset must draw square marker and exactly 1 X-axis timestamp.
  drawOscilloscopeCanvas({
    ctx: mockCtx,
    width: 600,
    height: 240,
    points: [{ time: 1700000000, s1: 12.5 }],
    visibleSeries: [{ key: "s1", label: "CF DNS" }],
    styles: resolveTraceStyles(false),
    yMax: 20,
    spanSec: 60,
    hoverIdx: null,
    isDark: false,
  });
  assert.equal(bezierCalls, 0, "line chart should use straight segments, not bezier curves");
  assert.equal(fillRects.length, 1, "single-value dataset must render a visible square marker");
  const xTickTexts = texts.filter((t) => t.x >= 42 && t.y > 200);
  assert.equal(xTickTexts.length, 1, "single timestamp must emit 1 X-axis label, not duplicates");

  // Multi-point dataset with an isolated point flanked by nulls must also draw its marker.
  fillRects.length = 0;
  strokeRects.length = 0;
  texts.length = 0;
  drawOscilloscopeCanvas({
    ctx: mockCtx,
    width: 600,
    height: 240,
    points: [
      { time: 1700000000, s1: 10 },
      { time: 1700000060, s1: null },
      { time: 1700000120, s1: 15 },
      { time: 1700000180, s1: null },
      { time: 1700000240, s1: 11 },
      { time: 1700000300, s1: 12 },
    ],
    visibleSeries: [{ key: "s1", label: "CF DNS" }],
    styles: resolveTraceStyles(false),
    yMax: 20,
    spanSec: 300,
    hoverIdx: null,
    isDark: false,
  });
  assert.equal(bezierCalls, 0);
  assert.ok(fillRects.length >= 4, "isolated and sparse data points must render square markers");

  // Short multi-point span within the same minute (e.g. 20s) must show seconds and zero duplicate X-axis labels.
  texts.length = 0;
  drawOscilloscopeCanvas({
    ctx: mockCtx,
    width: 600,
    height: 240,
    points: [
      { time: 1700000010, s1: 10 },
      { time: 1700000020, s1: 12 },
      { time: 1700000030, s1: 11 },
    ],
    visibleSeries: [{ key: "s1", label: "CF DNS" }],
    styles: resolveTraceStyles(false),
    yMax: 20,
    spanSec: 20,
    hoverIdx: null,
    isDark: false,
  });
  const shortTicks = texts.filter((t) => t.x >= 42 && t.y > 200).map((t) => t.text);
  assert.ok(shortTicks.length >= 2, "short multi-point span must render start and end timestamps");
  assert.equal(
    new Set(shortTicks).size,
    shortTicks.length,
    `short span X-axis labels must be distinct, got ${JSON.stringify(shortTicks)}`,
  );
  assert.match(shortTicks[0], /^\d{2}:\d{2}:\d{2}$/, "short span should include seconds");
});

test("English validation errors omit Chinese strings and editor sheets avoid nested AlertDialogs", () => {
  const cjkRe = /[\u4e00-\u9fff]/;

  const badRule = makeRuleDraft({
    name: "",
    metric: "probe_latency",
    threshold: -1,
    scope: { mode: "include", nodes: [], groups: [] },
  });
  badRule.threshold = "abc";
  const ruleErrs = validateRuleDraft(badRule, "en-US");
  assert.ok(Object.keys(ruleErrs).length >= 3);
  for (const [k, msg] of Object.entries(ruleErrs)) {
    assert.doesNotMatch(msg, cjkRe, `en-US rule validation error for ${k} leaked CJK: ${msg}`);
  }

  const badCh = makeChannelDraft({ type: "telegram", config: {}, secrets: {}, secrets_set: {} });
  const chErrs = validateChannelDraft(badCh, "en-US");
  assert.ok(Object.keys(chErrs).length >= 2);
  for (const [k, msg] of Object.entries(chErrs)) {
    assert.doesNotMatch(msg, cjkRe, `en-US channel validation error for ${k} leaked CJK: ${msg}`);
  }

  for (const err of [
    validateAdminPathInput("/api", "en-US"),
    validateAgentEndpointInput("ftp://bad", "en-US"),
    validatePublicSiteURLInput("ftp://bad", "en-US"),
    validatePublicImageURL("//evil.example/x.png", "站点 Icon", "en-US"),
    missingSecretChannelsNotice({ notify_channels: [{ type: "slack", secrets_set: { webhook: false } }] }, "en-US"),
  ]) {
    assert.ok(err, "expected non-empty validation error");
    assert.doesNotMatch(err, cjkRe, `en-US validator leaked CJK: ${err}`);
  }

  const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  for (const rel of [
    "src/features/admin/fleet/probes/ProbeEditorSheet.tsx",
    "src/features/admin/fleet/servers/NodeUpdateDangerTab.tsx",
  ]) {
    const src = fs.readFileSync(path.join(webRoot, rel), "utf8");
    assert.doesNotMatch(src, /<AlertDialog\b/, `${rel} must not nest AlertDialog inside Sheet`);
  }
});

test("DataTable row activation guards nested interactive controls and portals", () => {
  const makeEl = (tag, role = "", parent = null, attrs = {}) => {
    const el = {
      tagName: tag.toUpperCase(),
      role,
      attrs,
      parentElement: parent,
      children: [],
      contains(other) {
        let cur = other;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      closest(selector) {
        const parts = selector.split(",").map((s) => s.trim());
        let cur = this;
        while (cur) {
          for (const part of parts) {
            if (part.startsWith('[role="') && part.endsWith('"]')) {
              const expectedRole = part.slice(7, -2);
              if (cur.role === expectedRole) return cur;
            } else if (part.startsWith("[") && part.endsWith("]")) {
              const eqIdx = part.indexOf("=");
              if (eqIdx > 1) {
                const attrName = part.slice(1, eqIdx);
                const attrVal = part.slice(eqIdx + 2, -2);
                if (cur.attrs?.[attrName] === attrVal) return cur;
              }
            } else if (cur.tagName.toLowerCase() === part.toLowerCase()) {
              return cur;
            }
          }
          cur = cur.parentElement;
        }
        return null;
      },
    };
    if (parent) parent.children.push(el);
    return el;
  };

  assert.match(INTERACTIVE_ROW_TARGET_SELECTOR, /\[role="switch"\]/);
  assert.match(INTERACTIVE_ROW_TARGET_SELECTOR, /\[role="checkbox"\]/);
  assert.match(INTERACTIVE_ROW_TARGET_SELECTOR, /\[role="button"\]/);
  assert.match(INTERACTIVE_ROW_TARGET_SELECTOR, /\bsummary\b/);
  assert.match(INTERACTIVE_ROW_TARGET_SELECTOR, /\[contenteditable="true"\]/);

  const outerButton = makeEl("div", "button", null);
  const row = makeEl("tr", "", outerButton);
  const cell = makeEl("td", "", row);
  const plainSpan = makeEl("span", "", cell);
  const plainText = { parentElement: plainSpan };
  const nestedSwitch = makeEl("span", "switch", cell);
  const nestedSwitchThumb = makeEl("span", "", nestedSwitch);
  const nestedButton = makeEl("button", "", cell);
  const nestedSvgIcon = makeEl("svg", "", nestedButton);
  const nestedCheckbox = makeEl("span", "checkbox", cell);
  const nestedLink = makeEl("a", "", cell);
  const nestedSummary = makeEl("summary", "", cell);
  const nestedEditable = makeEl("div", "", cell, { contenteditable: "true" });
  const nestedTab = makeEl("div", "tab", cell);
  const nestedRadio = makeEl("div", "radio", cell);
  const nestedSlider = makeEl("div", "slider", cell);
  const portalMenu = makeEl("div", "", null);
  const portalMenuItem = makeEl("div", "menuitem", portalMenu);

  // Direct row, cell text, or text node inside row should trigger onRowClick (even if outer ancestor is interactive).
  assert.equal(shouldIgnoreRowActivation(row, row), false);
  assert.equal(shouldIgnoreRowActivation(cell, row), false);
  assert.equal(shouldIgnoreRowActivation(plainSpan, row), false);
  assert.equal(shouldIgnoreRowActivation(plainText, row), false);

  // Nested interactive descendants (including switch, checkbox, button/SVG child, link, summary, contenteditable, ARIA controls) must NOT trigger onRowClick.
  assert.equal(shouldIgnoreRowActivation(nestedSwitch, row), true);
  assert.equal(shouldIgnoreRowActivation(nestedSwitchThumb, row), true);
  assert.equal(shouldIgnoreRowActivation(nestedButton, row), true);
  assert.equal(shouldIgnoreRowActivation(nestedSvgIcon, row), true);
  assert.equal(shouldIgnoreRowActivation(nestedCheckbox, row), true);
  assert.equal(shouldIgnoreRowActivation(nestedLink, row), true);
  assert.equal(shouldIgnoreRowActivation(nestedSummary, row), true);
  assert.equal(shouldIgnoreRowActivation(nestedEditable, row), true);
  assert.equal(shouldIgnoreRowActivation(nestedTab, row), true);
  assert.equal(shouldIgnoreRowActivation(nestedRadio, row), true);
  assert.equal(shouldIgnoreRowActivation(nestedSlider, row), true);

  // Events bubbling from React portals outside the row DOM subtree must NOT trigger onRowClick.
  assert.equal(shouldIgnoreRowActivation(portalMenuItem, row), true);
  assert.equal(shouldIgnoreRowActivation(portalMenu, row), true);
});

test("horizontal admin nav scroll computes edge fades and keeps active tabs visible", () => {
  // No overflow -> no fades, scroll stays 0.
  assert.deepEqual(computeHorizontalNavFade(0, 600, 480), { left: false, right: false });
  assert.equal(
    computeHorizontalActiveScrollLeft({
      scrollLeft: 0,
      clientWidth: 600,
      scrollWidth: 480,
      itemOffsetLeft: 320,
      itemOffsetWidth: 64,
    }),
    0,
  );

  // Overflowing strip at start -> right fade only; off-screen active tab centers into view.
  assert.deepEqual(computeHorizontalNavFade(0, 170, 495), { left: false, right: true });
  const scrolledToSettings = computeHorizontalActiveScrollLeft({
    scrollLeft: 0,
    clientWidth: 170,
    scrollWidth: 495,
    itemOffsetLeft: 372,
    itemOffsetWidth: 68,
  });
  assert.ok(scrolledToSettings > 280 && scrolledToSettings <= 325);
  assert.deepEqual(computeHorizontalNavFade(scrolledToSettings, 170, 495), {
    left: true,
    right: true,
  });

  // Scrolled to end -> left fade only.
  assert.deepEqual(computeHorizontalNavFade(325, 170, 495), { left: true, right: false });
});

test("Agent onboarding, probe/channel confirmations, and endpoint notices avoid jargon and terminology drift", () => {
  assert.doesNotMatch(enUS["admin.servers.installDesc"], /\bhost\b/i);
  assert.match(enUS["admin.servers.installDesc"], /\btarget node\b/i);
  assert.doesNotMatch(enUS["admin.servers.loopbackWarn"], /\b(loopback|hosts?)\b/i);
  assert.match(enUS["admin.servers.loopbackWarn"], /\bremote nodes\b/i);

  assert.doesNotMatch(zhCN["admin.servers.installDesc"], /主机/);
  assert.match(zhCN["admin.servers.installDesc"], /目标节点/);
  assert.doesNotMatch(zhCN["admin.servers.loopbackWarn"], /回环|主机/);
  assert.match(zhCN["admin.servers.loopbackWarn"], /远程节点/);

  const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const agentSectionSrc = fs.readFileSync(
    path.join(webRoot, "src/features/admin/ops/settings/AgentSection.tsx"),
    "utf8",
  );
  const stringLiterals = [...agentSectionSrc.matchAll(/"((?:[^"\\\n]|\\.)*)"/g)].map((m) => m[1]);
  for (const literal of stringLiterals) {
    assert.doesNotMatch(literal, /\bloopback\b/i, `unexpected loopback jargon in AgentSection: ${literal}`);
    assert.doesNotMatch(literal, /回环/, `unexpected 回环 jargon in AgentSection: ${literal}`);
    assert.doesNotMatch(literal, /\bremote hosts?\b/i, `unexpected host terminology in AgentSection: ${literal}`);
    assert.doesNotMatch(literal, /远程主机/, `unexpected 远程主机 terminology in AgentSection: ${literal}`);
    assert.doesNotMatch(literal, /\bIngestion\b/, `unexpected Ingestion jargon in AgentSection: ${literal}`);
  }

  const probesPageSrc = fs.readFileSync(
    path.join(webRoot, "src/features/admin/fleet/probes/index.tsx"),
    "utf8",
  );
  assert.doesNotMatch(probesPageSrc, /catalog draft|草稿目录/);

  const kpiRowSrc = fs.readFileSync(
    path.join(webRoot, "src/features/admin/dashboard/DashboardKpiRow.tsx"),
    "utf8",
  );
  assert.doesNotMatch(kpiRowSrc, /监控主机/);

  const aiSheetSrc = fs.readFileSync(
    path.join(webRoot, "src/features/admin/ops/ai/AIProviderSheet.tsx"),
    "utf8",
  );
  assert.doesNotMatch(aiSheetSrc, /\bdraft URL\b|test the draft/);

  const chSheetSrc = fs.readFileSync(
    path.join(webRoot, "src/features/admin/ops/alerts/ChannelEditorSheet.tsx"),
    "utf8",
  );
  assert.match(chSheetSrc, /referencingRules\.length === 1 \? "that rule" : "those rules"/);
});

test("mobile admin navigation (< 768px) uses a left Sheet drawer and AdminTopbar drops horizontal scroll hook", () => {
  const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const topbarSrc = fs.readFileSync(
    path.join(webRoot, "src/features/admin/shell/AdminTopbar.tsx"),
    "utf8",
  );
  const drawerSrc = fs.readFileSync(
    path.join(webRoot, "src/features/admin/shell/AdminMobileNavSheet.tsx"),
    "utf8",
  );
  const stripSrc = fs.readFileSync(
    path.join(webRoot, "src/features/admin/shell/AdminSectionStrip.tsx"),
    "utf8",
  );

  // AdminTopbar no longer uses horizontal scroll fades; AdminSectionStrip keeps it.
  assert.doesNotMatch(topbarSrc, /useHorizontalNavScroll/);
  assert.match(stripSrc, /useHorizontalNavScroll/);

  // AdminTopbar mounts mobile menu trigger (< 768px), compact inline desktop nav (>= 768px), and AdminMobileNavSheet.
  assert.match(topbarSrc, /md:hidden/);
  assert.match(topbarSrc, /hidden h-full min-w-0 items-stretch md:flex lg:gap-0\.5/);
  assert.match(topbarSrc, /px-1\.5 text-\[13px\][\s\S]*?lg:px-2\.5/);
  assert.match(topbarSrc, /<ThemeLocaleMenus className="hidden md:inline-flex" \/>/);
  assert.match(topbarSrc, /<AdminMobileNavSheet\b/);

  // Drawer renders side="left", all ADMIN_NAV_ITEMS, locale + theme controls (WCAG Label-in-Name), and closes on >= 768px resize.
  assert.match(drawerSrc, /side="left"/);
  assert.match(drawerSrc, /ADMIN_NAV_ITEMS\.map/);
  assert.match(drawerSrc, /setLocale\(/);
  assert.match(drawerSrc, /setMode\(/);
  assert.match(drawerSrc, /shortLabel:\s*isEn \? "System" : "系统"/);
  assert.match(drawerSrc, /\(min-width:\s*768px\)/);
  assert.match(drawerSrc, /onOpenChange\(false\)/);
});

test("responsive table priority and sticky columns preserve selection, sorting, and user overrides", () => {
  // Breakpoint tier resolution boundaries.
  assert.equal(resolveViewportTier(Number.NaN), "mobile");
  assert.equal(resolveViewportTier(-10), "mobile");
  assert.equal(resolveViewportTier(0), "mobile");
  assert.equal(resolveViewportTier(390), "mobile");
  assert.equal(resolveViewportTier(767), "mobile");
  assert.equal(resolveViewportTier(768), "tablet");
  assert.equal(resolveViewportTier(1023), "tablet");
  assert.equal(resolveViewportTier(1024), "desktop");
  assert.equal(resolveViewportTier(1279), "desktop");
  assert.equal(resolveViewportTier(1280), "wide");
  assert.equal(resolveViewportTier(1440), "wide");

  assert.equal(resolveTierMinWidth("mobile"), 0);
  assert.equal(resolveTierMinWidth("tablet"), 768);
  assert.equal(resolveTierMinWidth("desktop"), 1024);
  assert.equal(resolveTierMinWidth("wide"), 1280);

  const nodeSpecs = [
    { id: "__select", enableHiding: false },
    { id: "node", enableHiding: false },
    { id: "status" },
    { id: "regionGroup", minWidth: TABLE_RESPONSIVE_BREAKPOINTS.desktop },
    { id: "system", minWidth: TABLE_RESPONSIVE_BREAKPOINTS.tablet },
    { id: "cpu" },
    { id: "memory" },
    { id: "disk", minWidth: TABLE_RESPONSIVE_BREAKPOINTS.tablet },
    { id: "network", minWidth: TABLE_RESPONSIVE_BREAKPOINTS.desktop },
    { id: "quota", minWidth: TABLE_RESPONSIVE_BREAKPOINTS.wide },
    { id: "expiry", minWidth: TABLE_RESPONSIVE_BREAKPOINTS.wide },
    { id: "actions", enableHiding: false },
  ];

  // Mobile (< 768px): auto-hides secondary columns while keeping selection, node, status, cpu, memory, actions.
  const mobileVis = resolveResponsiveColumnVisibility(nodeSpecs, 390);
  assert.equal(mobileVis.__select, true);
  assert.equal(mobileVis.node, true);
  assert.equal(mobileVis.actions, true);
  assert.equal(mobileVis.status, undefined);
  assert.equal(mobileVis.cpu, undefined);
  assert.equal(mobileVis.memory, undefined);
  assert.equal(mobileVis.regionGroup, false);
  assert.equal(mobileVis.system, false);
  assert.equal(mobileVis.disk, false);
  assert.equal(mobileVis.network, false);
  assert.equal(mobileVis.quota, false);
  assert.equal(mobileVis.expiry, false);

  // Tablet (768px): reveals system + disk so all 8 tablet columns fit without clipping.
  const tabletVis = resolveResponsiveColumnVisibility(nodeSpecs, 768);
  assert.equal(tabletVis.system, undefined);
  assert.equal(tabletVis.disk, undefined);
  assert.equal(tabletVis.regionGroup, false);
  assert.equal(tabletVis.network, false);
  assert.equal(tabletVis.quota, false);
  assert.equal(tabletVis.expiry, false);

  // Desktop (1024px): reveals regionGroup + network; quota + expiry remain hidden until 1280px.
  const desktopVis = resolveResponsiveColumnVisibility(nodeSpecs, 1024);
  assert.equal(desktopVis.regionGroup, undefined);
  assert.equal(desktopVis.network, undefined);
  assert.equal(desktopVis.quota, false);
  assert.equal(desktopVis.expiry, false);

  // Wide (>= 1280px): all columns visible.
  const wideVis = resolveResponsiveColumnVisibility(nodeSpecs, 1280);
  for (const col of nodeSpecs) {
    assert.notEqual(wideVis[col.id], false, `${col.id} should be visible at 1280px`);
  }

  // Non-hideable columns cannot be hidden even if overrides attempt false.
  const forcedHide = resolveResponsiveColumnVisibility(nodeSpecs, 390, {
    __select: false,
    node: false,
    actions: false,
  });
  assert.equal(forcedHide.__select, true);
  assert.equal(forcedHide.node, true);
  assert.equal(forcedHide.actions, true);

  // User override reconciliation on mobile: enabling Agent stores only { system: true }.
  let overrides = {};
  const afterShowAgent = { ...mobileVis, system: true };
  overrides = reconcileColumnVisibilityOverrides(nodeSpecs, 390, afterShowAgent, overrides);
  assert.deepEqual(overrides, { system: true });
  const mobileWithAgent = resolveResponsiveColumnVisibility(nodeSpecs, 390, overrides);
  assert.equal(mobileWithAgent.system, true);
  assert.equal(mobileWithAgent.regionGroup, false);

  // Resizing to 1280px keeps all responsive columns visible without losing unrelated defaults.
  const wideWithOverride = resolveResponsiveColumnVisibility(nodeSpecs, 1280, overrides);
  assert.equal(wideWithOverride.system, true);
  assert.equal(wideWithOverride.quota, undefined);

  // Toggling Agent back off on mobile clears the override cleanly.
  overrides = reconcileColumnVisibilityOverrides(
    nodeSpecs,
    390,
    { ...mobileWithAgent, system: false },
    overrides,
  );
  assert.deepEqual(overrides, {});

  // Cross-breakpoint override preservation: hiding Quota at 1280px survives toggling Agent on mobile.
  let crossOverrides = {};
  const wideAfterHideQuota = {
    ...resolveResponsiveColumnVisibility(nodeSpecs, 1280, crossOverrides),
    quota: false,
  };
  crossOverrides = reconcileColumnVisibilityOverrides(
    nodeSpecs,
    1280,
    wideAfterHideQuota,
    crossOverrides,
  );
  assert.deepEqual(crossOverrides, { quota: false });
  const mobileAfterShowAgent = {
    ...resolveResponsiveColumnVisibility(nodeSpecs, 390, crossOverrides),
    system: true,
  };
  crossOverrides = reconcileColumnVisibilityOverrides(
    nodeSpecs,
    390,
    mobileAfterShowAgent,
    crossOverrides,
  );
  assert.deepEqual(crossOverrides, { quota: false, system: true });
  const backToWide = resolveResponsiveColumnVisibility(nodeSpecs, 1280, crossOverrides);
  assert.equal(backToWide.quota, false);
  assert.equal(backToWide.system, true);

  // Scroll edge detection for sticky column dividers.
  assert.deepEqual(computeTableScrollEdges(0, 600, 600), { left: false, right: false });
  assert.deepEqual(computeTableScrollEdges(0, 358, 456), { left: false, right: true });
  assert.deepEqual(computeTableScrollEdges(48, 358, 456), { left: true, right: true });
  assert.deepEqual(computeTableScrollEdges(98, 358, 456), { left: true, right: false });

  // Integration check with TanStack Table: sorting and row selection keep working with mobile columnVisibility.
  let sorting = [{ id: "cpu", desc: true }];
  let rowSelection = { "n-2": true };
  const sampleTable = createTable({
    data: [
      { id: "n-1", name: "Alpha", cpu: 20, disk: 40 },
      { id: "n-2", name: "Beta", cpu: 85, disk: 50 },
    ],
    columns: [
      { id: "__select", enableSorting: false, enableHiding: false },
      { id: "node", accessorKey: "name", enableHiding: false },
      { id: "cpu", accessorKey: "cpu" },
      { id: "disk", accessorKey: "disk" },
      { id: "actions", enableSorting: false, enableHiding: false },
    ],
    getRowId: (r) => r.id,
    state: {
      sorting,
      rowSelection,
      columnVisibility: resolveResponsiveColumnVisibility(
        [
          { id: "__select", enableHiding: false },
          { id: "node", enableHiding: false },
          { id: "cpu" },
          { id: "disk", minWidth: 1024 },
          { id: "actions", enableHiding: false },
        ],
        390,
      ),
    },
    onStateChange: () => {},
    onSortingChange: (u) => {
      sorting = typeof u === "function" ? u(sorting) : u;
    },
    onRowSelectionChange: (u) => {
      rowSelection = typeof u === "function" ? u(rowSelection) : u;
    },
    enableSorting: true,
    enableRowSelection: true,
    renderFallbackValue: null,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });
  assert.deepEqual(
    sampleTable.getVisibleLeafColumns().map((c) => c.id),
    ["__select", "node", "cpu", "actions"],
  );
  assert.deepEqual(
    sampleTable.getRowModel().rows.map((r) => r.id),
    ["n-2", "n-1"],
  );
  assert.deepEqual(
    sampleTable.getSelectedRowModel().rows.map((r) => r.id),
    ["n-2"],
  );

  // Source contract: Admin Nodes columns pin node left (first) and actions right (last) with responsive priorities.
  const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const nodeColumnsSrc = fs.readFileSync(
    path.join(webRoot, "src/features/admin/fleet/servers/node-columns.tsx"),
    "utf8",
  );
  const nodeIdx = nodeColumnsSrc.indexOf('id: "node"');
  const statusIdx = nodeColumnsSrc.indexOf('id: "status"');
  const actionsIdx = nodeColumnsSrc.indexOf('id: "actions"');
  assert.ok(nodeIdx > 0 && statusIdx > nodeIdx && actionsIdx > statusIdx);
  assert.match(nodeColumnsSrc, /id:\s*"node"[\s\S]*?enableHiding:\s*false[\s\S]*?sticky:\s*"left"/);
  assert.match(
    nodeColumnsSrc,
    /id:\s*"actions"[\s\S]*?enableHiding:\s*false[\s\S]*?sticky:\s*"right"/,
  );
  assert.match(nodeColumnsSrc, /id:\s*"regionGroup"[\s\S]*?TABLE_RESPONSIVE_BREAKPOINTS\.desktop/);
  assert.match(nodeColumnsSrc, /id:\s*"system"[\s\S]*?TABLE_RESPONSIVE_BREAKPOINTS\.tablet/);
  assert.match(nodeColumnsSrc, /id:\s*"disk"[\s\S]*?TABLE_RESPONSIVE_BREAKPOINTS\.tablet/);
  assert.match(nodeColumnsSrc, /id:\s*"network"[\s\S]*?TABLE_RESPONSIVE_BREAKPOINTS\.desktop/);
  assert.match(nodeColumnsSrc, /id:\s*"quota"[\s\S]*?TABLE_RESPONSIVE_BREAKPOINTS\.wide/);
  assert.match(nodeColumnsSrc, /id:\s*"expiry"[\s\S]*?TABLE_RESPONSIVE_BREAKPOINTS\.wide/);

  // DataTable & Checkbox contracts: sticky dropdown bg parity, bounded checkbox hit target, container-pinned empty state, indeterminate dash.
  const dataTableSrc = fs.readFileSync(
    path.join(webRoot, "src/components/shared/data-table.tsx"),
    "utf8",
  );
  assert.match(dataTableSrc, /group-has-aria-expanded\/row:bg-card/);
  assert.match(dataTableSrc, /after:-inset-x-2\.5/);
  assert.match(dataTableSrc, /@container[\s\S]*?w-\[100cqi\]/);

  const checkboxSrc = fs.readFileSync(
    path.join(webRoot, "src/components/ui/checkbox.tsx"),
    "utf8",
  );
  assert.match(checkboxSrc, /data-\[state=indeterminate\]:bg-primary/);
  assert.match(checkboxSrc, /MinusIcon/);
});
