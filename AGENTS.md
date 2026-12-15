# Vitals Agent & Contributor Guide

Vitals is a single-binary server/agent fleet monitor written in Go (1.27+, `CGO_ENABLED=0`) with an embedded React 19 + TypeScript 6 + Tailwind v4 + Vite 8 frontend (`internal/server/web`).

## Architecture & Enforced Package DAG

Import boundaries are enforced by **both** `.golangci.yml` (`depguard`) and `internal/server/static_ast_guard_test.go` (`TestStaticASTImportBoundariesDAG`):

- **Leaf packages** (zero `vitals/internal/*` imports):
  - `internal/netguard` — RFC 6890 SSRF public-IP guard (formally verified by Z3 across all 2³² IPv4 & 2¹²⁸ IPv6 addresses; do not modify casually).
  - `internal/cmdutil` — CLI flags/env, URL/listen/admin-path validation, OS process/service helpers.
  - `internal/updater` — GitHub release binary self-update, SHA256 verification, pre-swap `-version` smoke test, Docker managed container recreate & rollback.
- **Metrics layer** (only `vitals/internal/cmdutil` allowed):
  - `internal/metrics` — cross-platform host/disk/GPU/network/virtualization collectors.
- **Metrics consumers** (only `vitals/internal/metrics` allowed):
  - `internal/agentrpc` — gRPC `vtbin`/`vtgob` control-plane wire codec & service definitions.
  - `internal/server/history` — embedded Prometheus TSDB resource/network/offline history stores.
- **Strict Agent ↔ Server isolation**:
  - `cmd/agent` and `internal/agent` MUST NOT import `internal/server/**`.
  - `cmd/server` and `internal/server` MUST NOT import `internal/agent/**`.
- **Frontend**: `internal/server/web` compiles into `internal/server/web/dist` and is embedded by `//go:embed` in `internal/server/server.go`.

## Fast Verification Loop

> **CRITICAL — Embedded `web/dist` concurrency rule:** Never run `npm --prefix internal/server/web run build` (`vite build`) concurrently with `go test`, `go build`, `go vet`, or `golangci-lint` — Vite empties `dist/` before writing new hashed assets, breaking `//go:embed`.

- **Go-only inner loop** (reuses existing `web/dist`):
  - `make fmt-check`
  - `make test-short` (runs with `VITALS_STRICT_INVARIANTS=1`)
  - `make test-race` (`VITALS_STRICT_INVARIANTS=1 go test -race -count=1 ./...`)
  - `go vet ./... && golangci-lint run ./...`
- **Web inner loop** (no `vite build` needed until final bundle check):
  - `make lint-web` (`tsc --noEmit` + `eslint .` + `prettier --check` via `format:check`)
  - `make test-web` (`node --test tests/*.test.mjs`)
- **Formal, script, fuzz & cross-platform gates**:
  - `make verify-formal` (`python3 scripts/verify_invariants_z3.py`, 11/11 Z3 proofs must return `unsat`)
  - `make lint-scripts` (`scripts/one-click.ps1` pure-ASCII check, `bash -n`, `shellcheck`)
  - `make fuzz-smoke` (short fuzz run over 9 security-critical parsers)
  - `STRICT_TOOLS=1` (e.g. `STRICT_TOOLS=1 make lint-go verify-formal` or `STRICT_TOOLS=1 make check`) fails non-zero instead of skipping when `golangci-lint` or `z3` is missing
  - Cross-compile check: `CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build ./cmd/server ./cmd/agent` and `CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build ./cmd/server ./cmd/agent`
- **Full local CI-equivalent gate**: `make check` (or `STRICT_TOOLS=1 make check`)

## Tool-Enforced Invariants (Do Not Duplicate Manually)

- **Go ↔ TS JSON & enum parity**: `internal/server/contract_ts_test.go` verifies struct JSON keys, `omitempty` optionality, union literals, and shared alert/validation constants against `internal/server/web/src/lib/types-*.ts`. Whenever changing API structs or TS wire types, run `go test ./internal/server -run TestContract`.
- **AST safety guards**: `internal/server/static_ast_guard_test.go` bans `http.DefaultClient`/`DefaultTransport`/`Get`/`Head`/`Post`/`PostForm`, `http.ListenAndServe*`/`Serve*` (require explicit `http.Server` timeouts), builtin `print`/`println`, `fmt.Print*` in `internal/**`, `"unsafe"` outside `*_windows.go`, and package DAG violations.
- **Formal SMT-LIB2 proofs**: `scripts/verify_invariants_z3.py` models `netguard`, `alert_rules` hysteresis, `oauth.matchOAuthEmail`, `docker_managed` rollback reachability and single-helper lock / target-image idempotency, server agent-update lease invariants, agent-side update idempotency, and 64-bit traffic counter saturation. Keep Z3 models updated when changing those state machines.
- **Design-by-Contract runtime invariants**: `internal/server/invariants.go` (`VerifyInvariants`, `SanitizeLoadedState`) and `dbc_invariants_test.go` (stateful `ddmin` model tests) verify store consistency; `GET /api/v1/health?check=invariants` exposes canary verification without leaking internal IDs.
- **AI prompt ↔ snapshot contract**: `internal/server/ai_eval_test.go` guards against prompt/schema drift, 48KB fleet bounding, truncation, and secret leakage.
- **Script constraints**: `scripts/one-click.ps1` MUST remain 100% pure ASCII (Windows PowerShell 5.1 UTF-8 BOM compatibility).

## Agent Judgment Checklist (Review Where No Tool Can Decide)

Focus human/agent code review on invariants that static tools cannot fully prove:

1. **Duplicate-event idempotency**: For every webhook/bot poll, OAuth callback, RPC/HTTP ingest or status report, self-update trigger, and outbound notification retry, verify what happens when the exact same event arrives twice (concurrently, after lease expiry, or across process restart). Ensure every in-memory dedup cache is strictly bounded (max size + TTL/eviction) and SQLite tables enforce `UNIQUE` constraints with safe deduplicating migrations.
2. **SSRF, auth & CSRF boundaries**: Verify untrusted URLs/hosts pass `netguard` (unless explicitly opted-in for private targets), redirects are disabled or host-allowlisted, cookie auth enforces same-origin CSRF, OAuth state is single-use, and secrets are never leaked in logs, errors, health endpoints, or LLM prompts.
3. **Concurrency & lock ordering**: Avoid holding mutexes across network/disk/subprocess I/O, avoid eager-evaluation ternary helpers (`pick`/`scIf`) that execute allocations or syscalls on unused branches, and check goroutine cancellation/shutdown (`sync.WaitGroup`).
4. **Backward-compatible persistence & wire formats**: Never silently drop user data in SQLite migrations; preserve Go↔TS JSON wire compatibility and `vtbin`/`vtgob` codec compatibility.
5. **LLM indirect prompt-injection boundaries**: Treat agent-supplied strings (`hostname`, `display_name`, probe `error`) strictly as untrusted data inside AI prompts.
