export { isLoopbackAgentHost } from "./validation.ts";

const GITHUB_UNIX_SCRIPT_URL =
  "https://raw.githubusercontent.com/retvyn/Vitals/main/scripts/one-click.sh";
const GITHUB_WINDOWS_SCRIPT_URL =
  "https://raw.githubusercontent.com/retvyn/Vitals/main/scripts/one-click.ps1";
const GITHUB_DOCKER_IMAGE = "ghcr.io/retvyn/vitals-agent:latest";

const sanitizeCommandArg = (value: string): string =>
  String(value)
    .replace(/[\r\n\0]+/g, "")
    .trim();

const escapeShell = (value: string): string => `'${String(value).replace(/'/g, "'\\''")}'`;

export function buildAgentInstallCommand(endpoint: string, token: string, nodeId?: string): string {
  const normalizedEndpoint = sanitizeCommandArg(endpoint);
  if (!normalizedEndpoint) return "";
  const normalizedToken = sanitizeCommandArg(token) || "<YOUR_AGENT_TOKEN>";
  const normalizedNodeId = typeof nodeId === "string" ? sanitizeCommandArg(nodeId) : "";

  const safeEndpoint = escapeShell(normalizedEndpoint);
  const safeToken = escapeShell(normalizedToken);
  const nodeIdFlag = normalizedNodeId ? ` --node-id ${escapeShell(normalizedNodeId)}` : "";
  return `curl -fsSL ${GITHUB_UNIX_SCRIPT_URL} | bash -s -- install-agent --server-url ${safeEndpoint} --agent-token ${safeToken}${nodeIdFlag}`;
}

export function buildAgentWindowsInstallCommand(
  endpoint: string,
  token: string,
  nodeId?: string
): string {
  const normalizedEndpoint = sanitizeCommandArg(endpoint);
  if (!normalizedEndpoint) return "";
  const normalizedToken = sanitizeCommandArg(token) || "<YOUR_AGENT_TOKEN>";
  const normalizedNodeId = typeof nodeId === "string" ? sanitizeCommandArg(nodeId) : "";

  const escapePwsh = (value: string) =>
    String(value).replace(/['\u2018\u2019\u201A\u201B]/g, "$&$&");
  const safeEndpoint = escapePwsh(normalizedEndpoint);
  const safeToken = escapePwsh(normalizedToken);
  const nodeIdFlag = normalizedNodeId ? ` -NodeId '${escapePwsh(normalizedNodeId)}'` : "";
  return `if ([Net.ServicePointManager]::SecurityProtocol -ne 0) { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072 }; & ([scriptblock]::Create((Invoke-RestMethod -UseBasicParsing '${GITHUB_WINDOWS_SCRIPT_URL}'))) install-agent -ServerUrl '${safeEndpoint}' -AgentToken '${safeToken}'${nodeIdFlag}`;
}

export function buildAgentDockerCommand(endpoint: string, token: string, nodeId?: string): string {
  const normalizedEndpoint = sanitizeCommandArg(endpoint);
  if (!normalizedEndpoint) return "";
  const normalizedToken = sanitizeCommandArg(token) || "<YOUR_AGENT_TOKEN>";
  const normalizedNodeId = typeof nodeId === "string" ? sanitizeCommandArg(nodeId) : "";

  const lines = [
    "docker run -d",
    "--name vitals-agent",
    "--restart always",
    "--network host",
    "--pid host",
    "-v /:/host:ro,rslave",
    "-v /proc:/host/proc:ro",
    "-v /sys:/host/sys:ro",
    "-v /etc:/host/etc:ro",
    `-e VITALS_SERVER_URL=${escapeShell(normalizedEndpoint)}`,
    `-e VITALS_AGENT_TOKEN=${escapeShell(normalizedToken)}`,
  ];
  if (normalizedNodeId) {
    lines.push(`-e VITALS_NODE_ID=${escapeShell(normalizedNodeId)}`);
  }
  lines.push(GITHUB_DOCKER_IMAGE);
  return lines.join(" \\\n  ");
}
