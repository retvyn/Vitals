<div align="center">
  <img src="./docs/icon.svg" width="72" height="72" alt="Vitals" />
  <h1>Vitals</h1>
  <p>Lightweight self-hosted server monitoring</p>
  <p>
    <a href="https://github.com/retvyn/Vitals/releases"><img src="https://img.shields.io/github/v/release/retvyn/Vitals?style=flat-square&color=0ea5e9" alt="Latest Release" /></a>
    <a href="https://github.com/retvyn/Vitals/pkgs/container/vitals-server"><img src="https://img.shields.io/badge/GHCR-docker-2496ed?style=flat-square&logo=docker&logoColor=white" alt="Docker GHCR" /></a>
    <a href="./LICENSE"><img src="https://img.shields.io/github/license/retvyn/Vitals?style=flat-square" alt="License" /></a>
  </p>
  <p><a href="./README.md">简体中文</a> · <strong>English</strong></p>
</div>

## Overview

<p align="center">
  <img src="./docs/dataflow-en.svg" width="100%" alt="Vitals Architecture and Data Flow" />
</p>

- **Single-binary deployment**: Ships the public status page, admin console, and built-in time-series storage in one executable. All state and history live under `data/` with no external database required.
- **Single-port communication**: Web access, live WebSocket updates, and agent reporting share port `25012` by default. Agents connect over gRPC first and fall back to HTTP automatically when behind a proxy that does not forward gRPC.
- **Real-time monitoring & visualization**: Public status page with a 3D / 2D global fleet map, Grid / List / Globe views, light/dark themes, bilingual UI (`English` / `简体中文`), and node inspector with multi-target latency charts; tracks CPU, memory, disk, network, GPU, physical disk SMART health, and ICMP / TCP latency.
- **Operations & alerting**: Built-in monthly traffic quotas, expiry reminders, multi-channel alerts (Telegram, Feishu, DingTalk, WeCom, Slack, Bark, Email), `⌘K` command palette, responsive mobile drawer navigation and adaptive node tables, AI diagnostics assistant, and remote updates.

Prebuilt binaries are available on [Releases](https://github.com/retvyn/Vitals/releases) for Linux (`amd64` / `arm64` / `armv7`), macOS (`Intel` / `Apple Silicon`), Windows (`x64`; Agent also supports `arm64`), and FreeBSD.

## Quick Start

### 1. Install Server

**Linux / macOS** (installs as a user service on macOS by default; use `sudo bash -s -- install-server` for a system daemon)

```bash
curl -fsSL https://raw.githubusercontent.com/retvyn/Vitals/main/scripts/one-click.sh \
  | bash -s -- install-server
```

**Windows (Administrator PowerShell)**

```powershell
if ([Net.ServicePointManager]::SecurityProtocol -ne 0) { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072 }
& ([scriptblock]::Create((Invoke-RestMethod -UseBasicParsing 'https://raw.githubusercontent.com/retvyn/Vitals/main/scripts/one-click.ps1'))) `
  install-server
```

**Docker Run**

```bash
docker run -d \
  --name vitals-server \
  --restart always \
  -p 25012:25012 \
  -v "$PWD/data:/data" \
  -v /var/run/docker.sock:/var/run/docker.sock \
  ghcr.io/retvyn/vitals-server:latest

# Print randomly generated admin console path, initial username, and password (cleared after first sign-in)
docker logs vitals-server
```

**Docker Compose** (full configuration template in [server-example.yml](./server-example.yml); uncomment options as needed)

```bash
curl -fsSLO https://raw.githubusercontent.com/retvyn/Vitals/main/server-example.yml
docker compose -f server-example.yml up -d
```

### 2. Connect Agents

Sign in to the admin console and open **Nodes → Install Agent** to copy an install command with your server URL and token pre-filled:

**Linux / macOS**

```bash
curl -fsSL https://raw.githubusercontent.com/retvyn/Vitals/main/scripts/one-click.sh \
  | bash -s -- install-agent \
    --server-url 'http://YOUR_SERVER:25012' \
    --agent-token 'YOUR_TOKEN'
```

**Windows (Administrator PowerShell)**

```powershell
if ([Net.ServicePointManager]::SecurityProtocol -ne 0) { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072 }
& ([scriptblock]::Create((Invoke-RestMethod -UseBasicParsing 'https://raw.githubusercontent.com/retvyn/Vitals/main/scripts/one-click.ps1'))) `
  install-agent `
  -ServerUrl 'http://YOUR_SERVER:25012' `
  -AgentToken 'YOUR_TOKEN'
```

**Docker Run (Linux)**

```bash
docker run -d \
  --name vitals-agent \
  --restart always \
  --network host \
  --pid host \
  -v /:/host:ro,rslave \
  -v /proc:/host/proc:ro \
  -v /sys:/host/sys:ro \
  -v /etc:/host/etc:ro \
  -e VITALS_SERVER_URL='http://YOUR_SERVER:25012' \
  -e VITALS_AGENT_TOKEN='YOUR_TOKEN' \
  ghcr.io/retvyn/vitals-agent:latest
```

**Docker Compose (Linux)** (download [agent-example.yml](./agent-example.yml), set `VITALS_SERVER_URL` and `VITALS_AGENT_TOKEN` in the file, then start)

```bash
curl -fsSLO https://raw.githubusercontent.com/retvyn/Vitals/main/agent-example.yml
docker compose -f agent-example.yml up -d
```

> To keep a fixed node ID (for example, to resume history after reinstalling an OS), pass `--node-id` / `-NodeId` / `-e VITALS_NODE_ID`. On a host with the agent already installed, run `reconnect-agent --node-id 'YOUR_NODE_ID' --agent-token 'YOUR_TOKEN'` to rebind it.

## Upgrade & Uninstall

You can update directly from the admin console: upgrade the server under **Settings → System**, and update agents individually or in batch from **Nodes** (Docker agents update in-place without mounting `docker.sock`; Docker server containers enable one-click self-updates automatically when `/var/run/docker.sock` is mounted — enabled by default in [server-example.yml](./server-example.yml)).

To upgrade or uninstall from the terminal:

```bash
# Linux / macOS (run without arguments for an interactive menu; pass --version vX.Y.Z to pin a version)
SCRIPT='https://raw.githubusercontent.com/retvyn/Vitals/main/scripts/one-click.sh'
curl -fsSL "$SCRIPT" | bash -s -- upgrade-server                # Upgrade Server (use upgrade-agent for Agent)
curl -fsSL "$SCRIPT" | bash -s -- uninstall-agent               # Uninstall Agent (Server untouched)
curl -fsSL "$SCRIPT" | bash -s -- uninstall-server --keep-data  # Uninstall Server (omit --keep-data to delete data/)
```

> On Windows Administrator PowerShell, run `one-click.ps1` with `upgrade-server`, `upgrade-agent`, `uninstall-agent`, or `uninstall-server -KeepData`.

---

<details>
<summary><strong>Configuration &amp; Directories</strong></summary>

- **Linux / macOS (system service)**: Server in `/opt/Vitals` (`data/`, `/etc/vitals/server.conf`); Agent in `/usr/local/lib/vitals-agent`.
- **macOS (user service)**: Server in `~/Library/Application Support/Vitals`, Agent in `~/Library/Application Support/VitalsAgent`.
- **Windows**: Server in `C:\ProgramData\Vitals`, Agent in `C:\ProgramData\VitalsAgent`.
- **Data directory (`data/`)**: Contains `vitals.db` (SQLite database for settings, node profiles, and alert states), `history/` (local time-series data), and `server.log`.

### Server Flags & Environment Variables

| Flag | Environment Variable | Default | Description |
|---|---|---|---|
| `-listen` | `VITALS_LISTEN` | `25012` | Listen port or address (fixed to `25012` inside Docker; remap host ports via `-p`) |
| `-split-port` | `VITALS_SPLIT_PORT` | `false` | Dual-port hard isolation: when `true`, opens port `25013` exclusively for the public status page & agent ingress while the main port serves admin only |
| `-public-listen` | `VITALS_PUBLIC_LISTEN` | — | Optional custom split public port for binary deployments (e.g. `25013`; fixed to `25013` inside Docker) |
| `-data-dir` | `VITALS_DATA_DIR` | `./data` (`/data` in Docker) | SQLite database and time-series data directory |
| `-trust-proxy-headers` | `VITALS_TRUST_PROXY_HEADERS` | `false` | Trust `X-Forwarded-*` headers behind reverse proxies |
| `-init` | — | `false` | Initialize the data directory, print forced-random bootstrap credentials, and exit |
| `-reset-password` | — | `false` | Reset admin password, print credentials, and exit |
| `-version` | — | `false` | Print version info and exit |

> First boot always generates randomized admin console path, username, password, JWT signing secret, and agent token, printed to stdout (`docker logs vitals-server`) until the first sign-in or password change.
>
> **Docker / Runtime Variables**: `TZ` (timezone, e.g. `Asia/Shanghai`), `GOMEMLIMIT` (Go GC soft limit, image default `300MiB`), `VITALS_DEPLOY_MODE` (`docker` / `binary`), `VITALS_ENABLE_DOCKER_UPDATE` (enabled by default when `/var/run/docker.sock` is mounted; set `0` to disable), `VITALS_DOCKER_SOCKET`, `VITALS_CONTAINER_ID`. Runtime user and capabilities are controlled directly by Docker / `docker-compose.yml` (`user:`, `cap_add:`, etc.).

### Agent Flags & Environment Variables

| Flag | Environment Variable | Default | Description |
|---|---|---|---|
| `-server-url` | `VITALS_SERVER_URL` | *(required)* | Server URL, e.g. `http://1.2.3.4:25012` |
| `-agent-token` | `VITALS_AGENT_TOKEN` | — | Registration token or per-node token |
| `-node-id` | `VITALS_NODE_ID` | Auto-derived | Set a fixed node ID (to preserve history across reinstalls) |
| `-interval` | `VITALS_INTERVAL` | `1s` | Sampling and reporting interval |
| `-net-iface` | `VITALS_NET_IFACE` | Auto | Comma-separated network interfaces to track |
| `-allow-private-remote-tests` | `VITALS_ALLOW_PRIVATE_REMOTE_TESTS` | `false` | Allow remote probes targeting private IPs |
| `-disable-update` | `VITALS_DISABLE_UPDATE` | `false` | Disable remote self-updates |
| `-version` | — | `false` | Print version info and exit |

> Node display aliases, groups, and network probe targets/intervals are configured exclusively from the admin console. In Docker, host mounts are fixed read-only under `/host` with zero runtime state files (the container only writes `/app` during in-place self-updates).

</details>

<details>
<summary><strong>Reverse Proxy (Nginx)</strong></summary>

```nginx
server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name monitor.example.com;
    # ssl_certificate /path/to/fullchain.pem;
    # ssl_certificate_key /path/to/privkey.pem;

    location /vitals.agentrpc.AgentService/ {
        grpc_pass grpc://127.0.0.1:25012;
    }

    location / {
        proxy_pass http://127.0.0.1:25012;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

When running behind a reverse proxy, set `VITALS_TRUST_PROXY_HEADERS=true` on the server and point agents' `--server-url` to `https://monitor.example.com`.

</details>

<details>
<summary><strong>FAQ</strong></summary>

1. **Reset admin password**: Stop the server, run `sudo /opt/Vitals/vitals-server -reset-password -data-dir /opt/Vitals/data` to generate and print a new password, then start the server again.
2. **ICMP probes show no latency**: ICMP requires `root` or `CAP_NET_RAW`; switch to TCP probes in unprivileged environments.
3. **Physical disk SMART**: The agent probes SMART automatically across device paths and driver types (including NVMe controller fallback and standby protection), and falls back silently in code to OS-level disk model, capacity, and I/O counters in unprivileged Docker containers or virtual machines—no manual Compose device mapping required.
4. **Notification blocked as private IP**: Outbound requests to private or reserved IP ranges (including fake-ip proxies) are blocked by default. If you need to send notifications to a LAN endpoint, enable **Allow Private / LAN Addresses** in that channel's settings.
5. **Migrate server data**: Copy the full `data/` directory to move all settings, history, and credentials. **Export Configuration Snapshot** strips passwords and secrets by design, so re-enter channel secrets after importing.

</details>

## Build from Source

```bash
npm --prefix internal/server/web ci && npm --prefix internal/server/web run build
go build -o dist/vitals-server ./cmd/server
go build -o dist/vitals-agent ./cmd/agent
```

## License

Released under the [MIT](./LICENSE) License.
