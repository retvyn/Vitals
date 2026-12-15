WEB_DIR := internal/server/web
BIN_DIR ?= dist
GO ?= go
NPM ?= npm
PYTHON ?= python3

.DEFAULT_GOAL := help

.PHONY: help bootstrap build-web build fmt fmt-check lint-web lint-go lint-scripts lint \
	test-web test-go test-short test-race verify-formal check

help:
	@printf '%s\n' \
		'Vitals development targets:' \
		'  make bootstrap       Install web frontend dependencies (npm ci)' \
		'  make build-web       Build embedded public & admin web assets' \
		'  make build           Build server and agent binaries (-trimpath -buildvcs=false)' \
		'  make fmt             Format all Go files with gofmt' \
		'  make fmt-check       Verify all Go files are gofmt-clean' \
		'  make lint-web        Typecheck and lint web frontend (tsc + eslint)' \
		'  make lint-go         Run go vet and golangci-lint (if installed)' \
		'  make lint-scripts    Verify one-click.ps1 ASCII purity and shell script syntax/lint' \
		'  make lint            Run fmt-check, lint-web, lint-go, and lint-scripts' \
		'  make test-web        Run web frontend contract and reachability tests' \
		'  make test-go         Run all Go tests (after building embedded web assets)' \
		'  make test-short      Run fast Go tests (-short)' \
		'  make test-race       Run Go tests with race detector' \
		'  make verify-formal   Run Z3 formal invariant proofs (when script and z3 are present)' \
		'  make check           Full local gate: fmt-check test-web lint-web lint-go lint-scripts verify-formal test-go'

bootstrap:
	$(NPM) --prefix $(WEB_DIR) ci

build-web:
	$(NPM) --prefix $(WEB_DIR) run build

build: build-web
	mkdir -p $(BIN_DIR)
	$(GO) build -trimpath -buildvcs=false -o $(BIN_DIR)/vitals-server ./cmd/server
	$(GO) build -trimpath -buildvcs=false -o $(BIN_DIR)/vitals-agent ./cmd/agent

fmt:
	gofmt -w .

fmt-check:
	@unformatted="$$(gofmt -l .)"; \
	if [ -n "$$unformatted" ]; then \
		echo "Unformatted Go files (run 'make fmt'):" >&2; \
		printf '%s\n' "$$unformatted" >&2; \
		exit 1; \
	fi

lint-web:
	$(NPM) --prefix $(WEB_DIR) run typecheck
	$(NPM) --prefix $(WEB_DIR) run lint

lint-go: build-web
	$(GO) vet ./...
	@if command -v golangci-lint >/dev/null 2>&1; then \
		golangci-lint run ./...; \
	else \
		echo "golangci-lint not installed; skipping golangci-lint"; \
	fi

lint-scripts:
	$(PYTHON) -c 'import pathlib, sys; p = pathlib.Path("scripts/one-click.ps1"); bad = [i for i, line in enumerate(p.read_bytes().splitlines(), 1) if any(b > 127 for b in line)]; bad and (print(f"{p}: non-ASCII bytes on lines {bad[:10]}", file=sys.stderr), sys.exit(1))'
	bash -n scripts/*.sh
	@if command -v shellcheck >/dev/null 2>&1; then \
		shellcheck -S warning scripts/*.sh; \
	else \
		echo "shellcheck not installed; skipping shellcheck"; \
	fi

lint: fmt-check lint-web lint-go lint-scripts

test-web:
	$(NPM) --prefix $(WEB_DIR) test

test-go: build-web
	$(GO) test ./...

test-short: build-web
	$(GO) test -short ./...

test-race: build-web
	$(GO) test -race ./...

verify-formal:
	@if [ ! -f scripts/verify_invariants_z3.py ]; then \
		echo "scripts/verify_invariants_z3.py not found; skipping formal verification"; \
	elif command -v z3 >/dev/null 2>&1 || [ -x /opt/homebrew/bin/z3 ] || [ -x /usr/local/bin/z3 ]; then \
		$(PYTHON) scripts/verify_invariants_z3.py; \
	else \
		echo "z3 binary not installed; skipping formal verification"; \
	fi

check: fmt-check test-web lint-web lint-go lint-scripts verify-formal test-go
