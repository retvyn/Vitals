<div align="center">
  <img src="./docs/icon.svg" width="72" height="72" alt="Vitals" />
  <h1>Vitals</h1>
  <p>轻量级自托管服务器监控系统</p>
  <p>
    <a href="https://github.com/retvyn/Vitals/releases"><img src="https://img.shields.io/github/v/release/retvyn/Vitals?style=flat-square&color=0ea5e9" alt="Latest Release" /></a>
    <a href="https://github.com/retvyn/Vitals/pkgs/container/vitals-server"><img src="https://img.shields.io/badge/GHCR-docker-2496ed?style=flat-square&logo=docker&logoColor=white" alt="Docker GHCR" /></a>
    <a href="./LICENSE"><img src="https://img.shields.io/github/license/retvyn/Vitals?style=flat-square" alt="License" /></a>
  </p>
  <p><strong>简体中文</strong> · <a href="./README_en.md">English</a></p>
</div>

## 概览

<p align="center">
  <img src="./docs/dataflow-zh.svg" width="100%" alt="Vitals 架构与数据流图" />
</p>

- **单文件部署**：单个可执行文件内嵌公开状态页、管理后台和本地时序存储，不需要额外部署数据库，所有数据保存在 `data/` 目录下。
- **单端口通信**：网页访问、WebSocket 实时推送与 Agent 上报默认共用 `25012` 端口；Agent 优先通过 gRPC 连接，经过不支持 gRPC 的反向代理时自动回退到 HTTP。
- **实时监控与可视化**：公开状态页提供 3D / 2D 全球节点拓扑、网格 / 列表 / 地球视图、浅深色与中英文切换、节点详情及多点延迟示波图；支持采集 CPU、内存、磁盘、网络、GPU、物理硬盘 SMART 与 ICMP / TCP 延迟探测。
- **运维管理与告警**：内置月度流量配额统计、到期提醒、多渠道告警通知（Telegram、飞书、钉钉、企业微信、Slack、Bark、邮件）、`⌘K` 快捷命令面板、移动端抽屉导航与响应式节点表格、AI 运维助手以及远程升级。

支持 Linux（`amd64` / `arm64` / `armv7`）、macOS（`Intel` / `Apple Silicon`）、Windows（`x64`，Agent 另支持 `arm64`）与 FreeBSD，预编译文件可在 [Releases](https://github.com/retvyn/Vitals/releases) 下载。

## 快速开始

### 1. 部署服务端

**Linux / macOS**（macOS 默认安装为当前用户服务，如需开机自启的系统服务可改用 `sudo bash -s -- install-server`）

```bash
curl -fsSL https://raw.githubusercontent.com/retvyn/Vitals/main/scripts/one-click.sh \
  | bash -s -- install-server
```

**Windows（管理员 PowerShell）**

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
  -e TZ=Asia/Shanghai \
  ghcr.io/retvyn/vitals-server:latest

# 查看随机生成的管理后台路径、初始管理员账号与密码（首次登录后自动销毁）
docker logs vitals-server
```

**Docker Compose**（完整配置示例见 [server-example.yml](./server-example.yml)，按需取消注释即可）

```bash
curl -fsSLO https://raw.githubusercontent.com/retvyn/Vitals/main/server-example.yml
docker compose -f server-example.yml up -d
```

### 2. 接入节点（Agent）

登录管理后台，打开 **节点管理 → 安装 Agent** 即可复制带服务端地址和令牌的安装命令：

**Linux / macOS**

```bash
curl -fsSL https://raw.githubusercontent.com/retvyn/Vitals/main/scripts/one-click.sh \
  | bash -s -- install-agent \
    --server-url 'http://YOUR_SERVER:25012' \
    --agent-token 'YOUR_TOKEN'
```

**Windows（管理员 PowerShell）**

```powershell
if ([Net.ServicePointManager]::SecurityProtocol -ne 0) { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072 }
& ([scriptblock]::Create((Invoke-RestMethod -UseBasicParsing 'https://raw.githubusercontent.com/retvyn/Vitals/main/scripts/one-click.ps1'))) `
  install-agent `
  -ServerUrl 'http://YOUR_SERVER:25012' `
  -AgentToken 'YOUR_TOKEN'
```

**Docker Run（Linux 宿主机）**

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
  -e TZ=Asia/Shanghai \
  -e VITALS_SERVER_URL='http://YOUR_SERVER:25012' \
  -e VITALS_AGENT_TOKEN='YOUR_TOKEN' \
  ghcr.io/retvyn/vitals-agent:latest
```

**Docker Compose（Linux 宿主机）**（下载 [agent-example.yml](./agent-example.yml) 并修改其中的 `VITALS_SERVER_URL` 与 `VITALS_AGENT_TOKEN` 后启动）

```bash
curl -fsSLO https://raw.githubusercontent.com/retvyn/Vitals/main/agent-example.yml
docker compose -f agent-example.yml up -d
```

> 如需指定节点 ID（例如重装系统后继续沿用原节点的历史数据），可在安装时追加 `--node-id` / `-NodeId` / `-e VITALS_NODE_ID`；已安装 Agent 的机器可直接执行 `reconnect-agent --node-id 'YOUR_NODE_ID' --agent-token 'YOUR_TOKEN'` 重新绑定。

## 升级与卸载

推荐直接在管理后台更新：在 **基础设置 → 系统信息** 升级服务端，在 **节点管理** 页面单台或批量升级各平台 Agent（Docker Agent 支持容器内直接更新，无需挂载 `docker.sock`；Docker 服务端默认挂载 `/var/run/docker.sock` 即自动开启一键重建更新，配置示例见 [server-example.yml](./server-example.yml)）。

也可以通过脚本手动升级或卸载：

```bash
# Linux / macOS（不带参数运行可进入交互菜单；支持通过 --version vX.Y.Z 指定版本）
SCRIPT='https://raw.githubusercontent.com/retvyn/Vitals/main/scripts/one-click.sh'
curl -fsSL "$SCRIPT" | bash -s -- upgrade-server                # 升级服务端（升级 Agent 改为 upgrade-agent）
curl -fsSL "$SCRIPT" | bash -s -- uninstall-agent               # 卸载 Agent（不影响服务端）
curl -fsSL "$SCRIPT" | bash -s -- uninstall-server --keep-data  # 卸载服务端（去掉 --keep-data 会一并删除 data/）
```

> Windows 请在管理员 PowerShell 中运行 `one-click.ps1`，子命令分别为 `upgrade-server`、`upgrade-agent`、`uninstall-agent`、`uninstall-server -KeepData`。

---

<details>
<summary><strong>配置参数与目录说明</strong></summary>

- **Linux / macOS（系统服务）**：服务端位于 `/opt/Vitals`（数据目录 `/opt/Vitals/data`，配置文件 `/etc/vitals/server.conf`）；Agent 位于 `/usr/local/lib/vitals-agent`。
- **macOS（用户服务）**：服务端位于 `~/Library/Application Support/Vitals`，Agent 位于 `~/Library/Application Support/VitalsAgent`。
- **Windows**：服务端位于 `C:\ProgramData\Vitals`，Agent 位于 `C:\ProgramData\VitalsAgent`。
- **数据目录 `data/`**：包含 `vitals.db`（SQLite 数据库，存储系统设置、节点档案与告警状态）、`history/`（本地时序数据）与 `server.log`。

### 服务端参数与环境变量

| 启动参数 | 环境变量 | 默认值 | 说明 |
|---|---|---|---|
| `-listen` | `VITALS_LISTEN` | `25012` | 监听端口或地址（Docker 容器内固定为 `25012`，请通过 `-p` 映射宿主机端口） |
| `-split-port` | `VITALS_SPLIT_PORT` | `false` | 双端口硬隔离模式：设为 `true` 时额外开放 `25013` 独立承载公开状态页与 Agent 接入（主端口仅开放管理后台） |
| `-public-listen` | `VITALS_PUBLIC_LISTEN` | — | 二进制部署下可选自定义双端口公开监听端口（如 `25013`；Docker 容器内固定为 `25013`） |
| `-data-dir` | `VITALS_DATA_DIR` | `./data`（Docker 中为 `/data`） | SQLite 数据库与时序数据目录 |
| `-trust-proxy-headers` | `VITALS_TRUST_PROXY_HEADERS` | `false` | 信任反向代理传递的 `X-Forwarded-*` 请求头 |
| `-init` | — | `false` | 初始化数据目录并打印强制随机生成的初始凭据后退出 |
| `-reset-password` | — | `false` | 重置管理员密码并打印新凭据后退出 |
| `-version` | — | `false` | 打印版本信息后退出 |

> 首次启动会强制随机生成管理后台路径、管理员账号、管理员密码、会话密钥与 Agent 令牌，并通过标准输出（`docker logs vitals-server`）打印，首次登录或修改密码后自动销毁。
>
> **Docker / 运行时变量**：`TZ`（时区，如 `Asia/Shanghai`）、`GOMEMLIMIT`（Go 内存软上限，镜像默认 `300MiB`）、`VITALS_DEPLOY_MODE`（`docker` / `binary`）、`VITALS_ENABLE_DOCKER_UPDATE`（挂载 `/var/run/docker.sock` 时默认开启；设为 `0` 可关闭）、`VITALS_DOCKER_SOCKET`、`VITALS_CONTAINER_ID`。容器运行用户与权限由 Docker / `docker-compose.yml`（如 `user:`、`cap_add:`）直接控制。

### Agent 参数与环境变量

| 启动参数 | 环境变量 | 默认值 | 说明 |
|---|---|---|---|
| `-server-url` | `VITALS_SERVER_URL` | *（必填）* | 服务端地址，例如 `http://1.2.3.4:25012` |
| `-agent-token` | `VITALS_AGENT_TOKEN` | — | 接入令牌或节点专属令牌 |
| `-node-id` | `VITALS_NODE_ID` | 自动派生 | 手动指定固定的节点 ID（重装迁移恢复历史数据时填写） |
| `-interval` | `VITALS_INTERVAL` | `1s` | 指标采集与上报间隔 |
| `-net-iface` | `VITALS_NET_IFACE` | 自动识别 | 指定统计流量的网卡，多个用逗号分隔 |
| `-allow-private-remote-tests` | `VITALS_ALLOW_PRIVATE_REMOTE_TESTS` | `false` | 允许服务端下发指向内网地址的探测任务 |
| `-disable-update` | `VITALS_DISABLE_UPDATE` | `false` | 禁止远程自动更新 |
| `-version` | — | `false` | 打印版本信息后退出 |

> 节点显示别名、分组以及网络探测目标与探测周期均在管理后台统一配置，不在客户端本地设置。Docker 部署下宿主机根目录固定以只读方式挂载在 `/host`，运行期纯只读采集且不落盘状态文件（仅容器内原地热更新时写入 `/app`）。

</details>

<details>
<summary><strong>反向代理（Nginx）</strong></summary>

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

使用反向代理时，建议在服务端开启 `VITALS_TRUST_PROXY_HEADERS=true`，并将 Agent 的 `--server-url` 设为 `https://monitor.example.com`。

</details>

<details>
<summary><strong>常见问题</strong></summary>

1. **忘记管理员密码**：先停止服务端，执行 `sudo /opt/Vitals/vitals-server -reset-password -data-dir /opt/Vitals/data` 重置并查看新密码，然后再启动服务。
2. **ICMP 探测没有延迟数据**：ICMP 需要 `root` 权限或 `CAP_NET_RAW` 能力；无相关权限时可改用 TCP 探测。
3. **物理硬盘 SMART 采集**：Agent 会按设备路径与驱动类型自动探测硬件 SMART（含 NVMe 控制器回退与休眠盘保护）；在无裸设备权限的标准 Docker 容器或云主机虚拟盘环境下，程序会自动静默回退至系统级物理盘型号、容量与 I/O 指标，无需额外手工配置。
4. **通知测试提示内网地址被拦截**：服务端默认拦截发往内网和保留网段的请求（开启透明代理或 fake-ip 时也可能触发）。如确需请求内网地址，请在对应通知渠道设置中开启 **允许内网 / 私有地址**。
5. **迁移服务端数据**：完整迁移直接复制整个 `data/` 目录即可。管理后台的 **导出配置快照** 会自动剔除密码与各类密钥，导入新实例后需重新填写密钥再启用。

</details>

## 从源码构建

```bash
npm --prefix internal/server/web ci && npm --prefix internal/server/web run build
go build -o dist/vitals-server ./cmd/server
go build -o dist/vitals-agent ./cmd/agent
```

## 许可证

基于 [MIT](./LICENSE) 许可证开源。
