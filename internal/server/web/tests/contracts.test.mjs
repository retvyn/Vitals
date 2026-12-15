import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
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
} from "../src/lib/latency.ts";
import { resolvePublicMonitorURL } from "../src/lib/api-core.ts";
import { resolveNodeGeo } from "../src/components/canvas/geo-data.ts";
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
