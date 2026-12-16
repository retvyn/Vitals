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
  findNearestOscPointIndex,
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
