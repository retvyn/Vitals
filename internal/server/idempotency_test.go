package server

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"vitals/internal/agentrpc"
	"vitals/internal/metrics"
	"vitals/internal/server/history"
	"vitals/internal/updater"

	"github.com/gorilla/websocket"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestIdempotencySQLiteV1ToV2DirtyMigrationAndUniqueConstraints(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), stateDBFileName)
	db, err := openSQLiteStateDB(dbPath, true)
	if err != nil {
		t.Fatalf("openSQLiteStateDB: %v", err)
	}
	ctx := context.Background()

	// Seed a legacy schema v1 database with non-unique indexes and dirty duplicate rows.
	v1DDL := `
CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE notify_channels (position INTEGER PRIMARY KEY, id TEXT NOT NULL, type TEXT NOT NULL, name TEXT NOT NULL, enabled INTEGER NOT NULL, config_json TEXT NOT NULL, secrets_json TEXT NOT NULL, last_test_json TEXT NOT NULL);
CREATE INDEX idx_notify_channels_id ON notify_channels(id);
CREATE TABLE alert_rules (position INTEGER PRIMARY KEY, id TEXT NOT NULL, name TEXT NOT NULL, metric TEXT NOT NULL, enabled INTEGER NOT NULL, rule_json TEXT NOT NULL);
CREATE INDEX idx_alert_rules_id ON alert_rules(id);
CREATE TABLE test_catalog (position INTEGER PRIMARY KEY, id TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, host TEXT NOT NULL, port INTEGER NOT NULL, interval_sec INTEGER NOT NULL, scope_json TEXT NOT NULL);
CREATE INDEX idx_test_catalog_id ON test_catalog(id);
CREATE TABLE node_profiles (node_id TEXT PRIMARY KEY, server_id TEXT NOT NULL, alias TEXT NOT NULL, primary_group TEXT NOT NULL, region TEXT NOT NULL, agent_auth_token TEXT NOT NULL, alert_enabled INTEGER, expire_at INTEGER NOT NULL, traffic_limit_bytes INTEGER NOT NULL, updated_at INTEGER NOT NULL, profile_json TEXT NOT NULL);
CREATE INDEX idx_node_profiles_server_id ON node_profiles(server_id);
CREATE INDEX idx_node_profiles_agent_token ON node_profiles(agent_auth_token);
CREATE TABLE node_states (node_id TEXT PRIMARY KEY, hostname TEXT NOT NULL, os TEXT NOT NULL, arch TEXT NOT NULL, first_seen_unix INTEGER NOT NULL, last_seen_unix INTEGER NOT NULL, state_json TEXT NOT NULL);
CREATE TABLE offline_sessions (node_id TEXT PRIMARY KEY, started_at INTEGER NOT NULL, session_json TEXT NOT NULL);
CREATE TABLE alerted_nodes (node_id TEXT PRIMARY KEY, offline_since INTEGER NOT NULL, retry_count INTEGER NOT NULL, next_retry_at INTEGER NOT NULL, alerted_json TEXT NOT NULL);
CREATE TABLE rule_alert_states (state_key TEXT PRIMARY KEY, node_id TEXT NOT NULL, rule_id TEXT NOT NULL, state TEXT NOT NULL, started_at INTEGER NOT NULL, state_json TEXT NOT NULL);
CREATE INDEX idx_rule_alert_states_node_rule ON rule_alert_states(node_id, rule_id);
CREATE TABLE pending_history_ops (op_key TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
PRAGMA user_version = 1;
`
	if _, err := db.ExecContext(ctx, v1DDL); err != nil {
		_ = closeSQLiteStateDB(db)
		t.Fatalf("seed v1 DDL: %v", err)
	}
	seedDML := []string{
		`INSERT INTO notify_channels VALUES (0, 'ch-dup', 'feishu', 'First', 1, '{}', '{}', 'null')`,
		`INSERT INTO notify_channels VALUES (1, 'ch-dup', 'feishu', 'Duplicate', 1, '{}', '{}', 'null')`,
		`INSERT INTO alert_rules VALUES (0, 'rule-dup', 'Rule A', 'cpu', 1, '{"id":"rule-dup","metric":"cpu"}')`,
		`INSERT INTO alert_rules VALUES (1, 'rule-dup', 'Rule A Dup', 'cpu', 1, '{"id":"rule-dup","metric":"cpu"}')`,
		`INSERT INTO test_catalog VALUES (0, 'cat-dup', 'Ping', 'icmp', '1.1.1.1', 0, 30, 'null')`,
		`INSERT INTO test_catalog VALUES (1, 'cat-dup', 'Ping Dup', 'icmp', '1.1.1.1', 0, 30, 'null')`,
		`INSERT INTO rule_alert_states VALUES ('node-1|rule-1', 'node-1', 'rule-1', 'firing', 100, '{"event_id":"ev-1"}')`,
		`INSERT INTO rule_alert_states VALUES ('node-1:legacy:rule-1', 'node-1', 'rule-1', 'firing', 200, '{"event_id":"ev-2"}')`,
		`INSERT INTO node_profiles VALUES ('node-a', 'srv-dup', 'A', '', '', 'tok-dup', 1, 0, 0, 100, '{"server_id":"srv-dup","agent_auth_token":"tok-dup"}')`,
		`INSERT INTO node_profiles VALUES ('node-b', 'srv-dup', 'B', '', '', 'tok-dup', 1, 0, 0, 200, '{"server_id":"srv-dup","agent_auth_token":"tok-dup"}')`,
		`INSERT INTO node_profiles VALUES ('node-c', '', 'C', '', '', '', 1, 0, 0, 50, '{}')`,
		`INSERT INTO node_profiles VALUES ('node-d', '', 'D', '', '', '', 1, 0, 0, 60, '{}')`,
	}
	for _, stmt := range seedDML {
		if _, err := db.ExecContext(ctx, stmt); err != nil {
			_ = closeSQLiteStateDB(db)
			t.Fatalf("seed dirty row %q: %v", stmt, err)
		}
	}

	// Run migration twice to prove migration itself is idempotent.
	for attempt := 1; attempt <= 2; attempt++ {
		if err := ensureSQLiteSchema(ctx, db); err != nil {
			_ = closeSQLiteStateDB(db)
			t.Fatalf("ensureSQLiteSchema attempt %d failed: %v", attempt, err)
		}
	}

	var ver int
	if err := db.QueryRowContext(ctx, "PRAGMA user_version").Scan(&ver); err != nil || ver != sqliteSchemaVersion {
		_ = closeSQLiteStateDB(db)
		t.Fatalf("user_version = %d (err=%v), want %d", ver, err, sqliteSchemaVersion)
	}

	// Verify dirty rows were deduplicated cleanly.
	assertCount := func(table string, want int) {
		t.Helper()
		var n int
		if err := db.QueryRowContext(ctx, "SELECT COUNT(*) FROM "+table).Scan(&n); err != nil || n != want {
			t.Fatalf("SELECT COUNT(*) FROM %s = %d (err=%v), want %d", table, n, err, want)
		}
	}
	assertCount("notify_channels", 1)
	assertCount("alert_rules", 1)
	assertCount("test_catalog", 1)
	assertCount("rule_alert_states", 1)
	assertCount("node_profiles", 4)

	// Verify winning rule_alert_states row kept the newest started_at=200.
	var winJSON string
	if err := db.QueryRowContext(ctx, "SELECT state_json FROM rule_alert_states WHERE node_id='node-1' AND rule_id='rule-1'").Scan(&winJSON); err != nil || !strings.Contains(winJSON, "ev-2") {
		t.Fatalf("surviving rule_alert_states state_json = %q (err=%v), want ev-2", winJSON, err)
	}

	// Verify duplicate server_id / agent_auth_token was cleared on the loser row while empty values coexist.
	var srvA, tokA, srvB, tokB string
	if err := db.QueryRowContext(ctx, "SELECT server_id, agent_auth_token FROM node_profiles WHERE node_id='node-a'").Scan(&srvA, &tokA); err != nil {
		t.Fatalf("scan node-a: %v", err)
	}
	if err := db.QueryRowContext(ctx, "SELECT server_id, agent_auth_token FROM node_profiles WHERE node_id='node-b'").Scan(&srvB, &tokB); err != nil {
		t.Fatalf("scan node-b: %v", err)
	}
	if srvA == srvB || (srvA != "srv-dup" && srvB != "srv-dup") || (srvA != "" && srvB != "") {
		t.Fatalf("expected one winner with srv-dup and loser cleared, got node-a=%q node-b=%q", srvA, srvB)
	}
	if tokA == tokB || (tokA != "tok-dup" && tokB != "tok-dup") || (tokA != "" && tokB != "") {
		t.Fatalf("expected one winner with tok-dup and loser cleared, got node-a=%q node-b=%q", tokA, tokB)
	}

	// Verify UNIQUE constraints now reject duplicate INSERTs.
	dupInserts := []struct {
		name string
		sql  string
	}{
		{"notify_channels.id", `INSERT INTO notify_channels VALUES (9, 'ch-dup', 'feishu', 'Dup2', 1, '{}', '{}', 'null')`},
		{"alert_rules.id", `INSERT INTO alert_rules VALUES (9, 'rule-dup', 'Dup2', 'cpu', 1, '{}')`},
		{"test_catalog.id", `INSERT INTO test_catalog VALUES (9, 'cat-dup', 'Dup2', 'icmp', '1.1.1.1', 0, 30, 'null')`},
		{"rule_alert_states(node_id,rule_id)", `INSERT INTO rule_alert_states VALUES ('node-1|dup', 'node-1', 'rule-1', 'firing', 300, '{}')`},
		{"node_profiles.server_id", `INSERT INTO node_profiles VALUES ('node-z', 'srv-dup', 'Z', '', '', 'tok-unique', 1, 0, 0, 300, '{}')`},
		{"node_profiles.agent_auth_token", `INSERT INTO node_profiles VALUES ('node-y', 'srv-unique', 'Y', '', '', 'tok-dup', 1, 0, 0, 300, '{}')`},
	}
	for _, tc := range dupInserts {
		if _, err := db.ExecContext(ctx, tc.sql); err == nil {
			t.Fatalf("expected UNIQUE constraint error for %s, but INSERT succeeded", tc.name)
		}
	}
	if err := closeSQLiteStateDB(db); err != nil {
		t.Fatalf("closeSQLiteStateDB: %v", err)
	}

	// Real startup round-trip on dirty v1 DBs (both read-before-migrate and migrate-before-read):
	// loadSQLitePersistedData -> SanitizeLoadedState -> Store.persist() -> reload must succeed with 0 UNIQUE errors & VerifyInvariants() == nil.
	for _, migrateFirst := range []bool{false, true} {
		name := "startup_roundtrip_load_before_migrate"
		if migrateFirst {
			name = "startup_roundtrip_migrate_before_load"
		}
		t.Run(name, func(t *testing.T) {
			dirtyPath := filepath.Join(t.TempDir(), stateDBFileName)
			dirtyDB, err := openSQLiteStateDB(dirtyPath, true)
			if err != nil {
				t.Fatalf("open dirty v1 db: %v", err)
			}
			if _, err := dirtyDB.ExecContext(ctx, v1DDL); err != nil {
				_ = closeSQLiteStateDB(dirtyDB)
				t.Fatalf("seed dirty v1 DDL: %v", err)
			}
			nowSec := time.Now().Unix()
			dirtyRows := []string{
				`INSERT INTO settings VALUES ('admin', '{"admin_path":"/admin","admin_user":"admin","admin_pass":"hash"}', 100)`,
				`INSERT INTO notify_channels VALUES (0, 'ch-dup', 'feishu', 'First', 1, '{}', '{}', 'null')`,
				`INSERT INTO notify_channels VALUES (1, 'ch-dup', 'feishu', 'Dup', 1, '{}', '{}', 'null')`,
				`INSERT INTO alert_rules VALUES (0, 'rule-dup', 'CPU High', 'cpu', 1, '{"id":"rule-dup","name":"CPU High","metric":"cpu","op":"gt","threshold":80,"ratio":0.7,"enabled":true,"scope":{"mode":"all"}}')`,
				`INSERT INTO alert_rules VALUES (1, 'rule-dup', 'CPU High Dup', 'cpu', 1, '{"id":"rule-dup","name":"CPU High Dup","metric":"cpu","op":"gt","threshold":90,"ratio":0.7,"enabled":true,"scope":{"mode":"all"}}')`,
				`INSERT INTO test_catalog VALUES (0, 'cat-dup', 'Ping', 'icmp', '1.1.1.1', 0, 30, 'null')`,
				`INSERT INTO test_catalog VALUES (1, 'cat-dup', 'Ping Dup', 'icmp', '1.1.1.1', 0, 30, 'null')`,
				`INSERT INTO node_profiles VALUES ('node-a', 'srv-dup', 'A', '', '', 'tok-dup', 1, 0, 0, 100, '{"server_id":"srv-dup","agent_auth_token":"tok-dup","alert_enabled":true}')`,
				`INSERT INTO node_profiles VALUES ('node-b', 'srv-dup', 'B', '', '', 'tok-dup', 1, 0, 0, 200, '{"server_id":"srv-dup","agent_auth_token":"tok-dup","alert_enabled":true}')`,
				fmt.Sprintf(`INSERT INTO node_states VALUES ('node-a', 'host-a', 'linux', 'amd64', %d, %d, '{"stats":{"node_id":"node-a","hostname":"host-a"},"first_seen":"%s","last_seen":"%s"}')`, nowSec-10, nowSec, time.Unix(nowSec-10, 0).UTC().Format(time.RFC3339), time.Unix(nowSec, 0).UTC().Format(time.RFC3339)),
				fmt.Sprintf(`INSERT INTO rule_alert_states VALUES ('node-a|rule-dup', 'node-a', 'rule-dup', 'firing', 100, '{"state":"firing","event_id":"ev-1","firing_since":"%s"}')`, time.Unix(100, 0).UTC().Format(time.RFC3339)),
				fmt.Sprintf(`INSERT INTO rule_alert_states VALUES ('node-a:legacy:rule-dup', 'node-a', 'rule-dup', 'firing', 200, '{"state":"firing","event_id":"ev-2","firing_since":"%s"}')`, time.Unix(200, 0).UTC().Format(time.RFC3339)),
			}
			for _, stmt := range dirtyRows {
				if _, err := dirtyDB.ExecContext(ctx, stmt); err != nil {
					_ = closeSQLiteStateDB(dirtyDB)
					t.Fatalf("seed dirty v1 row %q: %v", stmt, err)
				}
			}
			if migrateFirst {
				if err := ensureSQLiteSchema(ctx, dirtyDB); err != nil {
					_ = closeSQLiteStateDB(dirtyDB)
					t.Fatalf("ensureSQLiteSchema: %v", err)
				}
			}
			if err := closeSQLiteStateDB(dirtyDB); err != nil {
				t.Fatalf("close dirty v1 db: %v", err)
			}

			loaded, ok, err := loadSQLitePersistedData(dirtyPath)
			if err != nil || !ok {
				t.Fatalf("loadSQLitePersistedData(dirty): ok=%v err=%v", ok, err)
			}
			if len(loaded.Settings.NotifyChannels) != 1 || len(loaded.Settings.AlertRules) != 1 || len(loaded.Settings.TestCatalog) != 1 {
				t.Fatalf("loaded duplicates not deduplicated: channels=%d rules=%d catalog=%d",
					len(loaded.Settings.NotifyChannels), len(loaded.Settings.AlertRules), len(loaded.Settings.TestCatalog))
			}
			if loaded.Profiles["node-a"].AgentAuthToken == "" || loaded.Profiles["node-b"].AgentAuthToken != "" {
				t.Fatalf("expected node-a to keep tok-dup and node-b token cleared, got a=%q b=%q",
					loaded.Profiles["node-a"].AgentAuthToken, loaded.Profiles["node-b"].AgentAuthToken)
			}
			if loaded.Profiles["node-a"].ServerID == "" || loaded.Profiles["node-b"].ServerID == "" || loaded.Profiles["node-a"].ServerID == loaded.Profiles["node-b"].ServerID {
				t.Fatalf("expected distinct non-empty ServerIDs, got a=%q b=%q",
					loaded.Profiles["node-a"].ServerID, loaded.Profiles["node-b"].ServerID)
			}

			sdb, err := openSQLiteStateDB(dirtyPath, false)
			if err != nil {
				t.Fatalf("reopen dirty db: %v", err)
			}
			st := newTestStore(t)
			st.dataPath = dirtyPath
			st.stateDB = sdb
			st.mu.Lock()
			st.settings = loaded.Settings
			st.profiles = loaded.Profiles
			st.nodes = loaded.Nodes
			st.alertStates = loaded.AlertStates
			st.mu.Unlock()
			defer func() { _ = st.Close() }()

			st.SanitizeLoadedState()
			if err := st.VerifyInvariants(); err != nil {
				t.Fatalf("VerifyInvariants after SanitizeLoadedState failed: %v", err)
			}
			// Subsequent persist must upgrade to v2 and write cleanly with ZERO UNIQUE errors.
			if err := st.persist(); err != nil {
				t.Fatalf("Store.persist() after loading dirty v1 DB failed: %v", err)
			}
			reloaded, ok, err := loadSQLitePersistedData(dirtyPath)
			if err != nil || !ok {
				t.Fatalf("reload after persist: ok=%v err=%v", ok, err)
			}
			if len(reloaded.Settings.NotifyChannels) != 1 || len(reloaded.Settings.TestCatalog) != 1 || reloaded.Profiles["node-b"].AgentAuthToken != "" {
				t.Fatalf("unexpected reloaded state: channels=%d catalog=%d node-b tok=%q",
					len(reloaded.Settings.NotifyChannels), len(reloaded.Settings.TestCatalog), reloaded.Profiles["node-b"].AgentAuthToken)
			}
		})
	}

	// VerifyInvariants must reject duplicate ServerID and AgentAuthToken WITHOUT mutating profiles,
	// and must pass after SanitizeLoadedState repairs them.
	t.Run("verify_invariants_rejects_profile_duplicates_without_mutating", func(t *testing.T) {
		for _, tc := range []struct {
			name    string
			setup   func(st *Store)
			checkNo func(st *Store) bool
		}{
			{
				name: "duplicate_server_id",
				setup: func(st *Store) {
					st.profiles["n1"] = &NodeProfile{ServerID: "srv-same", AlertEnabled: new(true)}
					st.profiles["n2"] = &NodeProfile{ServerID: "srv-same", AlertEnabled: new(true)}
				},
				checkNo: func(st *Store) bool {
					return st.profiles["n1"].ServerID == "srv-same" && st.profiles["n2"].ServerID == "srv-same"
				},
			},
			{
				name: "duplicate_agent_auth_token",
				setup: func(st *Store) {
					st.profiles["n1"] = &NodeProfile{ServerID: "srv-1", AgentAuthToken: "tok-same", AlertEnabled: new(true)}
					st.profiles["n2"] = &NodeProfile{ServerID: "srv-2", AgentAuthToken: "tok-same", AlertEnabled: new(true)}
				},
				checkNo: func(st *Store) bool {
					return st.profiles["n1"].AgentAuthToken == "tok-same" && st.profiles["n2"].AgentAuthToken == "tok-same"
				},
			},
		} {
			t.Run(tc.name, func(t *testing.T) {
				st := newTestStore(t)
				st.mu.Lock()
				tc.setup(st)
				st.mu.Unlock()
				if err := st.VerifyInvariants(); err == nil {
					t.Fatalf("expected VerifyInvariants to reject %s, got nil", tc.name)
				}
				st.mu.RLock()
				unmutated := tc.checkNo(st)
				st.mu.RUnlock()
				if !unmutated {
					t.Fatalf("VerifyInvariants mutated profiles while checking %s", tc.name)
				}
				st.SanitizeLoadedState()
				if err := st.VerifyInvariants(); err != nil {
					t.Fatalf("VerifyInvariants after SanitizeLoadedState failed for %s: %v", tc.name, err)
				}
			})
		}
	})
}

func TestIdempotencyTelegramBotDuplicateUpdateRestartAndAllowPrivateToggle(t *testing.T) {
	oldInterval := telegramConfigWatchInterval
	telegramConfigWatchInterval = 25 * time.Millisecond
	t.Cleanup(func() { telegramConfigWatchInterval = oldInterval })

	dbPath := filepath.Join(t.TempDir(), stateDBFileName)

	var (
		mu           sync.Mutex
		sentMessages []string
		seenOffsets  []string
		pollPhase    atomic.Int32 // 0: initial dup batch, 1: after restart redelivery, 2: after allow_private toggle
		phase1Polled = make(chan struct{}, 4)
		phase2Polled = make(chan struct{}, 4)
		phase3Polled = make(chan struct{}, 4)
		stopSrv      = make(chan struct{})
		pollInPhase  [3]atomic.Int32
	)

	tgSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasSuffix(r.URL.Path, "/setMyCommands"):
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"ok":true}`))
		case strings.HasSuffix(r.URL.Path, "/sendMessage"):
			body, _ := io.ReadAll(r.Body)
			mu.Lock()
			sentMessages = append(sentMessages, string(body))
			mu.Unlock()
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"ok":true}`))
		case strings.HasSuffix(r.URL.Path, "/getUpdates"):
			phase := pollPhase.Load()
			off := r.URL.Query().Get("offset")
			mu.Lock()
			seenOffsets = append(seenOffsets, fmt.Sprintf("p%d:%s", phase, off))
			mu.Unlock()
			n := pollInPhase[phase].Add(1)
			w.Header().Set("Content-Type", "application/json")
			switch phase {
			case 0:
				if n == 1 {
					// Exact same UpdateID=42 twice in a single batch!
					_ = json.NewEncoder(w).Encode(telegramUpdateResponse{
						Ok: true,
						Result: []telegramUpdate{
							{UpdateID: 42, Message: &telegramMessage{Text: "/all", From: &telegramUser{ID: 1001}, Chat: &telegramChat{ID: 1001, Type: "private"}}},
							{UpdateID: 42, Message: &telegramMessage{Text: "/all", From: &telegramUser{ID: 1001}, Chat: &telegramChat{ID: 1001, Type: "private"}}},
						},
					})
					return
				}
				if n == 2 {
					// Redeliver UpdateID=42 again on poll #2 to verify watermark filter.
					_ = json.NewEncoder(w).Encode(telegramUpdateResponse{
						Ok: true,
						Result: []telegramUpdate{
							{UpdateID: 42, Message: &telegramMessage{Text: "/all", From: &telegramUser{ID: 1001}, Chat: &telegramChat{ID: 1001, Type: "private"}}},
						},
					})
					return
				}
				select {
				case phase1Polled <- struct{}{}:
				default:
				}
			case 1:
				if n == 1 {
					// Even if Telegram/proxy redelivers UpdateID=42 after restart, bot must skip it.
					_ = json.NewEncoder(w).Encode(telegramUpdateResponse{
						Ok: true,
						Result: []telegramUpdate{
							{UpdateID: 42, Message: &telegramMessage{Text: "/all", From: &telegramUser{ID: 1001}, Chat: &telegramChat{ID: 1001, Type: "private"}}},
						},
					})
					return
				}
				select {
				case phase2Polled <- struct{}{}:
				default:
				}
			case 2:
				if n == 1 {
					_ = json.NewEncoder(w).Encode(telegramUpdateResponse{
						Ok: true,
						Result: []telegramUpdate{
							{UpdateID: 42, Message: &telegramMessage{Text: "/all", From: &telegramUser{ID: 1001}, Chat: &telegramChat{ID: 1001, Type: "private"}}},
						},
					})
					return
				}
				select {
				case phase3Polled <- struct{}{}:
				default:
				}
			}
			select {
			case <-r.Context().Done():
			case <-stopSrv:
			}
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer tgSrv.Close()
	defer close(stopSrv)

	openBotStore := func() *Store {
		sdb, err := openSQLiteStateDB(dbPath, true)
		if err != nil {
			t.Fatalf("openSQLiteStateDB: %v", err)
		}
		st := newTestStore(t)
		st.dataPath = dbPath
		st.stateDB = sdb
		st.mu.Lock()
		st.settings.NotifyChannels = []NotifyChannel{{
			ID:      "tg-idemp",
			Type:    notifyChannelTypeTelegram,
			Enabled: true,
			Config:  map[string]string{"chat_ids": "1001", "api_endpoint": tgSrv.URL, "allow_private": "true"},
			Secrets: map[string]string{"bot_token": "123456:IDEMP_TOKEN_AAA"},
		}}
		st.mu.Unlock()
		return st
	}

	// Phase 0: duplicate UpdateID in same batch + repeated poll -> exactly 1 sendMessage.
	st1 := openBotStore()
	ctx1, cancel1 := context.WithCancel(context.Background())
	done1 := startTelegramBot(ctx1, st1)
	select {
	case <-phase1Polled:
	case <-time.After(3 * time.Second):
		cancel1()
		<-done1
		_ = st1.Close()
		t.Fatalf("timed out waiting for phase 0 completion")
	}
	cancel1()
	<-done1
	if err := st1.Close(); err != nil {
		t.Fatalf("st1.Close: %v", err)
	}

	mu.Lock()
	if len(sentMessages) != 1 {
		mu.Unlock()
		t.Fatalf("after duplicate batch + redelivery, expected exactly 1 sendMessage, got %d", len(sentMessages))
	}
	mu.Unlock()

	// Phase 1: restart with brand-new Store pointing to same SQLite DB -> must poll with offset=43 and skip UpdateID=42.
	pollPhase.Store(1)
	st2 := openBotStore()
	defer func() { _ = st2.Close() }()
	ctx2, cancel2 := context.WithCancel(context.Background())
	done2 := startTelegramBot(ctx2, st2)
	select {
	case <-phase2Polled:
	case <-time.After(3 * time.Second):
		cancel2()
		<-done2
		t.Fatalf("timed out waiting for post-restart poll")
	}

	// Phase 2: toggle AllowPrivate (true -> false -> true) on same bot token -> offset must NOT reset to 0.
	st2.mu.Lock()
	st2.settings.NotifyChannels[0].Config["allow_private"] = "false"
	st2.mu.Unlock()
	time.Sleep(80 * time.Millisecond)
	pollPhase.Store(2)
	st2.mu.Lock()
	st2.settings.NotifyChannels[0].Config["allow_private"] = "true"
	st2.mu.Unlock()

	select {
	case <-phase3Polled:
	case <-time.After(3 * time.Second):
		cancel2()
		<-done2
		t.Fatalf("timed out waiting for post-AllowPrivate-toggle poll")
	}
	cancel2()
	<-done2

	mu.Lock()
	defer mu.Unlock()
	if len(sentMessages) != 1 {
		t.Fatalf("expected exactly 1 total sendMessage across duplicate batch, restart, and AllowPrivate toggle; got %d", len(sentMessages))
	}
	foundRestartOffset43 := false
	foundToggleOffset43 := false
	for _, off := range seenOffsets {
		if off == "p1:43" {
			foundRestartOffset43 = true
		}
		if off == "p2:43" {
			foundToggleOffset43 = true
		}
		if off == "p1:" || off == "p1:0" || off == "p2:" || off == "p2:0" {
			t.Fatalf("offset unexpectedly reset to 0 after restart/toggle: %v", seenOffsets)
		}
	}
	if !foundRestartOffset43 || !foundToggleOffset43 {
		t.Fatalf("expected offset=43 on both restart and AllowPrivate toggle, got %v", seenOffsets)
	}
}

func TestIdempotencyOAuthCallbackSequentialAndConcurrentReplay(t *testing.T) {
	store := newTestStore(t)
	store.mu.Lock()
	store.settings.AdminAuth = AdminAuthSettings{
		PasswordLoginEnabled: true,
		GitHub: OAuth2ProviderSettings{
			Enabled:       true,
			ClientID:      "gh-client-id",
			ClientSecret:  "gh-client-secret",
			AllowedLogins: []string{"octocat"},
		},
	}
	store.mu.Unlock()

	var tokenExchangeCalls atomic.Int32
	origFactory := adminOAuthHTTPClientFactory
	t.Cleanup(func() { adminOAuthHTTPClientFactory = origFactory })
	adminOAuthHTTPClientFactory = func() *http.Client {
		return &http.Client{
			Transport: idempRoundTripFunc(func(r *http.Request) (*http.Response, error) {
				switch {
				case strings.Contains(r.URL.Host, "github.com") && strings.Contains(r.URL.Path, "access_token"):
					tokenExchangeCalls.Add(1)
					return &http.Response{
						StatusCode: http.StatusOK,
						Header:     http.Header{"Content-Type": {"application/json"}},
						Body:       io.NopCloser(strings.NewReader(`{"access_token":"gho_test_token","token_type":"bearer"}`)),
					}, nil
				case strings.HasSuffix(r.URL.Path, "/user"):
					return &http.Response{
						StatusCode: http.StatusOK,
						Header:     http.Header{"Content-Type": {"application/json"}},
						Body:       io.NopCloser(strings.NewReader(`{"id":42,"login":"octocat","email":"octocat@example.com"}`)),
					}, nil
				case strings.HasSuffix(r.URL.Path, "/user/emails"):
					return &http.Response{
						StatusCode: http.StatusOK,
						Header:     http.Header{"Content-Type": {"application/json"}},
						Body:       io.NopCloser(strings.NewReader(`[{"email":"octocat@example.com","primary":true,"verified":true}]`)),
					}, nil
				default:
					return &http.Response{StatusCode: http.StatusNotFound, Body: io.NopCloser(strings.NewReader(""))}, nil
				}
			}),
		}
	}

	jwtSecret := "oauth-idempotency-secret"
	startH := handleAdminOAuthStart(store, jwtSecret, false)
	cbH := handleAdminOAuthCallback(store, jwtSecret, false)

	startFlow := func() (*http.Cookie, string) {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, "http://panel.example.com/api/v1/login/oauth/start?provider=github", nil)
		rec := httptest.NewRecorder()
		startH.ServeHTTP(rec, req)
		if rec.Code != http.StatusFound {
			t.Fatalf("oauth start status = %d, want 302", rec.Code)
		}
		var stateCookie *http.Cookie
		for _, c := range rec.Result().Cookies() {
			if c.Name == adminOAuthStateCookieName {
				stateCookie = c
				break
			}
		}
		if stateCookie == nil {
			t.Fatalf("missing %s cookie", adminOAuthStateCookieName)
		}
		loc, err := rec.Result().Location()
		if err != nil {
			t.Fatalf("parse redirect Location: %v", err)
		}
		state := loc.Query().Get("state")
		if state == "" {
			t.Fatalf("missing state param in redirect %q", loc.String())
		}
		return stateCookie, state
	}

	// 1. Sequential replay of identical (cookie, code, state).
	cookie1, state1 := startFlow()
	mkCBReq := func(c *http.Cookie, state, code string) *http.Request {
		r := httptest.NewRequest(http.MethodGet, fmt.Sprintf("http://panel.example.com/api/v1/login/oauth/callback?code=%s&state=%s", code, state), nil)
		r.AddCookie(c)
		return r
	}

	rec1 := httptest.NewRecorder()
	cbH.ServeHTTP(rec1, mkCBReq(cookie1, state1, "code-seq-1"))
	if rec1.Code != http.StatusFound {
		t.Fatalf("first callback status = %d body=%s, want 302", rec1.Code, rec1.Body.String())
	}

	rec2 := httptest.NewRecorder()
	cbH.ServeHTTP(rec2, mkCBReq(cookie1, state1, "code-seq-1"))
	if rec2.Code != http.StatusUnauthorized || !strings.Contains(rec2.Body.String(), "already used") {
		t.Fatalf("replayed callback status = %d body=%q, want 401 already used", rec2.Code, rec2.Body.String())
	}
	if got := tokenExchangeCalls.Load(); got != 1 {
		t.Fatalf("sequential replay tokenExchangeCalls = %d, want 1", got)
	}

	// 2. Concurrent replay of identical (cookie, code, state).
	tokenExchangeCalls.Store(0)
	cookie2, state2 := startFlow()
	barrier := make(chan struct{})
	codesOut := make([]int, 2)
	var wg sync.WaitGroup
	for i := range 2 {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			<-barrier
			rec := httptest.NewRecorder()
			cbH.ServeHTTP(rec, mkCBReq(cookie2, state2, "code-conc-1"))
			codesOut[idx] = rec.Code
		}(i)
	}
	close(barrier)
	wg.Wait()

	okCount, unauthCount := 0, 0
	for _, code := range codesOut {
		switch code {
		case http.StatusFound:
			okCount++
		case http.StatusUnauthorized:
			unauthCount++
		}
	}
	if okCount != 1 || unauthCount != 1 {
		t.Fatalf("concurrent OAuth callback codes = %v, want one 302 and one 401", codesOut)
	}
	if got := tokenExchangeCalls.Load(); got != 1 {
		t.Fatalf("concurrent replay tokenExchangeCalls = %d, want 1", got)
	}
}

type idempRoundTripFunc func(*http.Request) (*http.Response, error)

func (f idempRoundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestIdempotencyAgentIngestHTTPGRPCAndPreRebootTrafficGuard(t *testing.T) {
	hm, err := history.OpenManager(t.TempDir(), 7)
	if err != nil {
		t.Fatalf("OpenManager: %v", err)
	}
	defer func() { _ = hm.Close() }()

	store := newTestStore(t)
	store.mu.Lock()
	store.historyManager = hm
	store.settings.AgentToken = "bootstrap-ingest-secret"
	store.mu.Unlock()

	hub := &Hub{clients: map[*websocket.Conn]*hubClient{}}
	api := newAgentAPI(store, hub)
	rpcSrv := &agentRPCServer{api: api}

	nodeID := "node-ingest-idemp"
	_, agentTok, apiErr := api.registerNormalized(nodeID, "bootstrap-ingest-secret")
	if apiErr != nil {
		t.Fatalf("registerNormalized: %v", apiErr)
	}

	now := time.Now()
	lat1 := 12.5
	pkt1 := metrics.NodeStats{
		NodeID:    nodeID,
		Hostname:  "edge-1",
		Timestamp: now.Unix(),
		UptimeSec: 1000,
		CPU:       metrics.CPUInfo{UsagePercent: 50.0, Cores: 4},
		Memory:    metrics.MemInfo{Total: 8 << 30, Used: 2 << 30, UsedPercent: 25.0},
		Network:   metrics.NetworkIO{BytesSent: 10_000, BytesRecv: 20_000},
		NetworkTests: []metrics.NetworkTestResult{{
			Name: "CF", Type: "icmp", Host: "1.1.1.1", Status: "ok", LatencyMs: &lat1, PacketLoss: 0,
		}},
		NetworkTestsChanged: true,
	}

	// Send exact same packet #1 twice (first via ingest API, then after a 1.1s retry delay via gRPC ReportStats).
	// Crossing a 1s wall-clock boundary proves duplicate pkt1 does NOT create a second TSDB sample at t+1s.
	if _, err := api.ingest(pkt1, agentTok); err != nil {
		t.Fatalf("ingest pkt1 #1: %v", err)
	}
	time.Sleep(1100 * time.Millisecond)
	store.mu.Lock()
	clear(store.agentIngestRate)
	store.mu.Unlock()
	if _, err := rpcSrv.ReportStats(context.Background(), &agentrpc.ReportStatsRequest{AgentToken: agentTok, Stats: pkt1}); err != nil {
		t.Fatalf("gRPC ReportStats pkt1 #2: %v", err)
	}

	// Simulate next ingest window (5s later) so rate limiter allows the second pair of packets.
	store.mu.Lock()
	clear(store.agentIngestRate)
	store.mu.Unlock()

	// Send packet #2 (+1500 sent, +3000 recv, CPU 90%) twice as well.
	lat2 := 15.0
	pkt2 := pkt1
	pkt2.Timestamp = now.Unix() + 5
	pkt2.UptimeSec = 1005
	pkt2.CPU.UsagePercent = 90.0
	pkt2.Network.BytesSent = 11_500
	pkt2.Network.BytesRecv = 23_000
	pkt2.NetworkTests = []metrics.NetworkTestResult{{
		Name: "CF", Type: "icmp", Host: "1.1.1.1", Status: "ok", LatencyMs: &lat2, PacketLoss: 0,
	}}
	if _, err := api.ingest(pkt2, agentTok); err != nil {
		t.Fatalf("ingest pkt2 #1: %v", err)
	}
	if _, err := api.ingest(pkt2, agentTok); err != nil {
		t.Fatalf("ingest pkt2 #2: %v", err)
	}

	// Assert traffic delta matches sending once (+1500 sent, +3000 recv).
	store.mu.RLock()
	tc := store.profiles[nodeID].TrafficCounter
	if tc == nil || tc.AccSent != 1500 || tc.AccRecv != 3000 {
		store.mu.RUnlock()
		t.Fatalf("unexpected TrafficCounter after duplicate packets: %+v (want AccSent=1500, AccRecv=3000)", tc)
	}
	store.mu.RUnlock()

	// Assert network TSDB recorded 2 points (1 per distinct packet, not 4).
	netEntries, err := hm.NetworkStore().QueryPublicRange(context.Background(), nodeID, now.Add(-time.Minute), now.Add(time.Minute))
	if err != nil {
		t.Fatalf("QueryPublicRange: %v", err)
	}
	totalNetPts := 0
	for _, entry := range netEntries {
		totalNetPts += len(entry.Times)
	}
	if totalNetPts != 2 {
		t.Fatalf("network TSDB recorded %d points for 2 unique (4 delivered) packets, want 2", totalNetPts)
	}

	// Flush resource bucket and assert unbiased mean CPU = (50 + 90) / 2 = 70.0 (not skewed by duplicates).
	if err := hm.FlushResourceHistory(now.Add(2 * time.Minute)); err != nil {
		t.Fatalf("FlushResourceHistory: %v", err)
	}
	resHist, err := hm.ResourceStore().QueryPublicRange(context.Background(), nodeID, now.Add(-time.Minute), now.Add(2*time.Minute))
	if err != nil {
		t.Fatalf("ResourceStore.QueryPublicRange: %v", err)
	}
	if resHist == nil || len(resHist.CPU) != 1 || resHist.CPU[0] == nil || *resHist.CPU[0] != 70.0 {
		t.Fatalf("expected unbiased single resource bucket CPU mean 70.0, got %+v", resHist)
	}

	// Delayed pre-reboot packet arriving after a post-reboot packet must NOT double-count traffic quota.
	nodeReboot := "node-reboot-guard"
	_, rebootTok, apiErr := api.registerNormalized(nodeReboot, "bootstrap-ingest-secret")
	if apiErr != nil {
		t.Fatalf("registerNormalized reboot node: %v", apiErr)
	}
	preReboot := metrics.NodeStats{
		NodeID:    nodeReboot,
		Hostname:  "reboot-host",
		Timestamp: now.Unix(),
		UptimeSec: 50_000,
		Network:   metrics.NetworkIO{BytesSent: 50_000_000_000, BytesRecv: 10_000_000_000},
	}
	if _, err := api.ingest(preReboot, rebootTok); err != nil {
		t.Fatalf("ingest preReboot: %v", err)
	}
	postReboot := metrics.NodeStats{
		NodeID:    nodeReboot,
		Hostname:  "reboot-host",
		Timestamp: now.Unix() + 40,
		UptimeSec: 10,
		Network:   metrics.NetworkIO{BytesSent: 1_000_000, BytesRecv: 2_000_000},
	}
	if _, err := api.ingest(postReboot, rebootTok); err != nil {
		t.Fatalf("ingest postReboot: %v", err)
	}
	store.mu.Lock()
	clear(store.agentIngestRate)
	store.mu.Unlock()
	delayedPreReboot := metrics.NodeStats{
		NodeID:    nodeReboot,
		Hostname:  "reboot-host",
		Timestamp: now.Unix() - 1,
		UptimeSec: 49_999,
		Network:   metrics.NetworkIO{BytesSent: 50_000_000_000, BytesRecv: 10_000_000_000},
	}
	if _, err := api.ingest(delayedPreReboot, rebootTok); err != nil {
		t.Fatalf("ingest delayedPreReboot: %v", err)
	}
	store.mu.RLock()
	rtc := store.profiles[nodeReboot].TrafficCounter
	storedUptime := store.nodes[nodeReboot].Stats.UptimeSec
	store.mu.RUnlock()
	if rtc == nil || rtc.AccSent != 1_000_000 || rtc.AccRecv != 2_000_000 {
		t.Fatalf("delayed pre-reboot packet corrupted traffic quota: %+v (want AccSent=1000000 AccRecv=2000000)", rtc)
	}
	if storedUptime != 10 {
		t.Fatalf("delayed pre-reboot packet overwrote post-reboot uptime: got %d, want 10", storedUptime)
	}

	// Concurrent offline recovery duplicate packets must append only 1 offline event.
	offStart := now.Add(-10 * time.Minute).UTC()
	store.mu.Lock()
	clear(store.agentIngestRate)
	store.offlineSessions[nodeID] = OfflineSessionState{StartedAt: offStart.Unix()}
	store.mu.Unlock()
	recPkt := pkt2
	recPkt.Timestamp = now.Unix() + 20
	recPkt.UptimeSec = 1020
	barrier := make(chan struct{})
	var wg sync.WaitGroup
	for range 2 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			latCopy := lat2
			pktCopy := recPkt
			pktCopy.NetworkTests = []metrics.NetworkTestResult{{
				Name: "CF", Type: "icmp", Host: "1.1.1.1", Status: "ok", LatencyMs: &latCopy, PacketLoss: 0,
			}}
			<-barrier
			_, _ = api.ingest(pktCopy, agentTok)
		}()
	}
	close(barrier)
	wg.Wait()
	offInsights, err := hm.OfflineStore().QueryInsights(context.Background(), nodeID, now.Add(time.Minute), 10)
	if err != nil {
		t.Fatalf("OfflineStore.QueryInsights: %v", err)
	}
	if offInsights.TotalCount != 1 || len(offInsights.RecentSessions) != 1 {
		t.Fatalf("expected exactly 1 offline event on concurrent recovery duplicates, got total=%d recent=%d", offInsights.TotalCount, len(offInsights.RecentSessions))
	}

	// Same-timestamp packets with changed Disk, GPU, NetworkTests (without NetworkTestsChanged), or StaticInfo MUST be accepted.
	t.Run("same_timestamp_changed_fields_accepted_and_reconnect_updates_last_seen", func(t *testing.T) {
		nodeMut := "node-same-sec-mut"
		_, mutTok, apiErr := api.registerNormalized(nodeMut, "bootstrap-ingest-secret")
		if apiErr != nil {
			t.Fatalf("registerNormalized mut node: %v", apiErr)
		}
		baseTS := now.Unix() + 100
		gpu3D := 10.0
		pLat1 := 8.5
		basePkt := metrics.NodeStats{
			NodeID:       nodeMut,
			NodeName:     "mut-1",
			Hostname:     "mut-host",
			OS:           "Debian 12",
			Arch:         "amd64",
			StaticInfo:   true,
			Timestamp:    baseTS,
			UptimeSec:    500,
			CPU:          metrics.CPUInfo{UsagePercent: 20, Cores: 4, Model: "EPYC"},
			Memory:       metrics.MemInfo{Total: 8 << 30, Used: 1 << 30, UsedPercent: 12.5},
			Disk:         []metrics.DiskPartition{{Device: "/dev/vda1", Mountpoint: "/", Fstype: "ext4", Total: 100, Used: 40, Free: 60, UsedPercent: 40}},
			GPUCollected: true,
			GPU:          []metrics.GPUInfo{{Index: 0, ID: "gpu0", Name: "RTX", UtilizationPercent: 10, Engine3DPercent: &gpu3D}},
			NetworkTests: []metrics.NetworkTestResult{{Name: "CF", Type: "icmp", Host: "1.1.1.1", Status: "ok", LatencyMs: &pLat1}},
		}
		if _, err := api.ingest(basePkt, mutTok); err != nil {
			t.Fatalf("base ingest: %v", err)
		}

		resetRate := func() {
			store.mu.Lock()
			clear(store.agentIngestRate)
			store.mu.Unlock()
		}

		// 1. Same timestamp, Disk usage spike -> accepted.
		resetRate()
		diskSpike := basePkt
		diskSpike.Disk = []metrics.DiskPartition{{Device: "/dev/vda1", Mountpoint: "/", Fstype: "ext4", Total: 100, Used: 92, Free: 8, UsedPercent: 92}}
		if _, err := api.ingest(diskSpike, mutTok); err != nil {
			t.Fatalf("disk spike ingest: %v", err)
		}
		store.mu.RLock()
		gotDisk := store.nodes[nodeMut].Stats.Disk[0].UsedPercent
		store.mu.RUnlock()
		if gotDisk != 92 {
			t.Fatalf("same-timestamp Disk change dropped: got UsedPercent=%v, want 92", gotDisk)
		}

		// 2. Same timestamp, GPU telemetry change -> accepted.
		resetRate()
		gpu3DNext := 77.0
		gpuSpike := diskSpike
		gpuSpike.GPUCollected = true
		gpuSpike.GPU = []metrics.GPUInfo{{Index: 0, ID: "gpu0", Name: "RTX", UtilizationPercent: 77, Engine3DPercent: &gpu3DNext}}
		if _, err := api.ingest(gpuSpike, mutTok); err != nil {
			t.Fatalf("gpu spike ingest: %v", err)
		}
		store.mu.RLock()
		gotGPU := store.nodes[nodeMut].Stats.GPU[0].UtilizationPercent
		store.mu.RUnlock()
		if gotGPU != 77 {
			t.Fatalf("same-timestamp GPU change dropped: got UtilizationPercent=%v, want 77", gotGPU)
		}

		// 3. Same timestamp, NetworkTests updated WITHOUT NetworkTestsChanged -> accepted.
		resetRate()
		pLat2 := 42.5
		probeUpdate := gpuSpike
		probeUpdate.NetworkTestsChanged = false
		probeUpdate.NetworkTests = []metrics.NetworkTestResult{{Name: "CF", Type: "icmp", Host: "1.1.1.1", Status: "ok", LatencyMs: &pLat2}}
		if _, err := api.ingest(probeUpdate, mutTok); err != nil {
			t.Fatalf("probe update ingest: %v", err)
		}
		store.mu.RLock()
		gotLat := store.nodes[nodeMut].Stats.NetworkTests[0].LatencyMs
		store.mu.RUnlock()
		if gotLat == nil || *gotLat != 42.5 {
			t.Fatalf("same-timestamp NetworkTests change (without NetworkTestsChanged) dropped: got %v, want 42.5", gotLat)
		}

		// 4. Same timestamp, StaticInfo metadata update -> accepted.
		resetRate()
		staticUpdate := probeUpdate
		staticUpdate.StaticInfo = true
		staticUpdate.OS = "Debian 12.9"
		staticUpdate.CPU.Cores = 8
		if _, err := api.ingest(staticUpdate, mutTok); err != nil {
			t.Fatalf("static update ingest: %v", err)
		}
		store.mu.RLock()
		gotOS, gotCores := store.nodes[nodeMut].Stats.OS, store.nodes[nodeMut].Stats.CPU.Cores
		store.mu.RUnlock()
		if gotOS != "Debian 12.9" || gotCores != 8 {
			t.Fatalf("same-timestamp StaticInfo change dropped: got OS=%q Cores=%d", gotOS, gotCores)
		}

		// 5. Stuck-timestamp packet arriving after >=15s offline MUST update LastSeen (preventing offline flap).
		staleTime := time.Now().Add(-25 * time.Second)
		store.mu.Lock()
		clear(store.agentIngestRate)
		ns := store.nodes[nodeMut]
		ns.LastSeen = staleTime
		store.nodes[nodeMut] = ns
		store.offlineSessions[nodeMut] = OfflineSessionState{StartedAt: staleTime.Unix()}
		store.mu.Unlock()

		// Send exact same staticUpdate packet (identical timestamp & fields) after 25s silence.
		pLatCopy := pLat2
		gpu3DCopy := gpu3DNext
		reconnectPkt := staticUpdate
		reconnectPkt.GPU = []metrics.GPUInfo{{Index: 0, ID: "gpu0", Name: "RTX", UtilizationPercent: 77, Engine3DPercent: &gpu3DCopy}}
		reconnectPkt.NetworkTests = []metrics.NetworkTestResult{{Name: "CF", Type: "icmp", Host: "1.1.1.1", Status: "ok", LatencyMs: &pLatCopy}}
		if _, err := api.ingest(reconnectPkt, mutTok); err != nil {
			t.Fatalf("reconnect stuck-timestamp ingest: %v", err)
		}
		store.mu.RLock()
		newLastSeen := store.nodes[nodeMut].LastSeen
		_, stillOffline := store.offlineSessions[nodeMut]
		store.mu.RUnlock()
		if !newLastSeen.After(staleTime.Add(10 * time.Second)) {
			t.Fatalf("stuck-timestamp reconnect left LastSeen stale: prev=%v got=%v", staleTime, newLastSeen)
		}
		if stillOffline {
			t.Fatalf("expected offlineSessions[%q] cleared after reconnect", nodeMut)
		}
	})
}

func TestIdempotencyAgentRegistrationHTTPGRPCAndRateQuota(t *testing.T) {
	store := newTestStore(t)
	store.mu.Lock()
	store.settings.AgentToken = "bootstrap-reg-secret"
	store.mu.Unlock()

	hub := &Hub{clients: map[*websocket.Conn]*hubClient{}}
	api := newAgentAPI(store, hub)
	rpcSrv := &agentRPCServer{api: api}

	id1, tok1, apiErr := api.registerNormalized("node-reg-idemp", "bootstrap-reg-secret")
	if apiErr != nil || id1 != "node-reg-idemp" || tok1 == "" {
		t.Fatalf("initial registerNormalized failed: id=%q tok=%q err=%v", id1, tok1, apiErr)
	}

	// Retry 35 times sequentially (more than the 30/min register:* quota) via HTTP API & gRPC.
	for i := range 35 {
		if i%2 == 0 {
			id, tok, err := api.registerNormalized("node-reg-idemp", "bootstrap-reg-secret")
			if err != nil || id != id1 || tok != tok1 {
				t.Fatalf("retry #%d failed: id=%q tok=%q err=%v", i, id, tok, err)
			}
		} else {
			resp, err := rpcSrv.Register(context.Background(), &agentrpc.RegisterRequest{
				NodeID:         "node-reg-idemp",
				BootstrapToken: "bootstrap-reg-secret",
			})
			if err != nil || resp.NodeID != id1 || resp.AgentToken != tok1 {
				t.Fatalf("gRPC retry #%d failed: resp=%+v err=%v", i, resp, err)
			}
		}
	}

	// Concurrent retries must all return the exact same token.
	barrier := make(chan struct{})
	tokens := make([]string, 8)
	errs := make([]*agentAPIError, 8)
	var wg sync.WaitGroup
	for i := range 8 {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			<-barrier
			_, tokens[idx], errs[idx] = api.registerNormalized("node-reg-idemp", "bootstrap-reg-secret")
		}(i)
	}
	close(barrier)
	wg.Wait()
	for i := range 8 {
		if errs[i] != nil || tokens[i] != tok1 {
			t.Fatalf("concurrent retry #%d got tok=%q err=%v, want %q", i, tokens[i], errs[i], tok1)
		}
	}
}

func TestIdempotencyAgentUpdateReportHTTPGRPCAndReload(t *testing.T) {
	// 1. Duplicate in-flight report: 200 OK, 1 persist, 1 broadcast.
	t.Run("duplicate_in_flight_no_repersist", func(t *testing.T) {
		store := newTestStore(t)
		store.dataPath = filepath.Join(t.TempDir(), "hook-only.db")
		var persistCalls atomic.Int32
		store.persistSaveHook = func(string, PersistedData) error {
			persistCalls.Add(1)
			return nil
		}
		store.mu.Lock()
		store.settings.AgentToken = "bs-upd"
		store.nodes["node-u1"] = NodeState{Stats: metrics.NodeStats{NodeID: "node-u1", AgentVersion: "v1.0.0"}, LastSeen: time.Now()}
		store.profiles["node-u1"] = &NodeProfile{
			ServerID:                 "srv-u1",
			AgentAuthToken:           "tok-u1",
			AlertEnabled:             new(true),
			AgentUpdate:              &AgentUpdateInstruction{ID: "upd-inflight-1", Version: "v2.0.0", RequestedAt: time.Now().Unix()},
			AgentUpdateState:         agentUpdateStatePending,
			AgentUpdateTargetVersion: "v2.0.0",
		}
		store.mu.Unlock()

		api := newAgentAPI(store, &Hub{clients: map[*websocket.Conn]*hubClient{}})
		rep := AgentUpdateReport{ID: "upd-inflight-1", State: agentUpdateStateUpdating, Version: "v2.0.0", Message: "downloading"}
		if err := api.reportUpdate("node-u1", "tok-u1", rep); err != nil {
			t.Fatalf("first reportUpdate: %v", err)
		}
		if err := api.reportUpdate("node-u1", "tok-u1", rep); err != nil {
			t.Fatalf("duplicate reportUpdate: %v", err)
		}
		if got := persistCalls.Load(); got != 1 {
			t.Fatalf("persistCalls = %d, want 1 (duplicate in-flight report must not re-persist)", got)
		}
	})

	// 2. Duplicate terminal report across HTTP, gRPC, and SQLite reload; conflicting state -> 409.
	t.Run("duplicate_terminal_persists_across_reload_and_rejects_conflict", func(t *testing.T) {
		dbPath := filepath.Join(t.TempDir(), stateDBFileName)
		sdb, err := openSQLiteStateDB(dbPath, true)
		if err != nil {
			t.Fatalf("openSQLiteStateDB: %v", err)
		}
		store := newTestStore(t)
		store.dataPath = dbPath
		store.stateDB = sdb
		store.mu.Lock()
		store.nodes["node-u2"] = NodeState{Stats: metrics.NodeStats{NodeID: "node-u2", AgentVersion: "v1.0.0"}, LastSeen: time.Now()}
		store.profiles["node-u2"] = &NodeProfile{
			ServerID:                 "srv-u2",
			AgentAuthToken:           "tok-u2",
			AlertEnabled:             new(true),
			AgentUpdate:              &AgentUpdateInstruction{ID: "upd-term-1", Version: "v2.0.0", RequestedAt: time.Now().Unix()},
			AgentUpdateState:         agentUpdateStateUpdating,
			AgentUpdateTargetVersion: "v2.0.0",
			AgentUpdateLeaseUntil:    time.Now().Add(10 * time.Minute).Unix(),
		}
		store.mu.Unlock()
		if err := store.persist(); err != nil {
			t.Fatalf("initial persist: %v", err)
		}

		api := newAgentAPI(store, &Hub{clients: map[*websocket.Conn]*hubClient{}})
		rpcSrv := &agentRPCServer{api: api}

		rep := AgentUpdateReport{ID: "upd-term-1", State: agentUpdateStateSucceeded, Version: "v2.0.0", Message: "updated"}
		if err := api.reportUpdate("node-u2", "tok-u2", rep); err != nil {
			t.Fatalf("first terminal reportUpdate: %v", err)
		}
		// Exact duplicate via HTTP helper -> 200 OK idempotently.
		if err := api.reportUpdate("node-u2", "tok-u2", rep); err != nil {
			t.Fatalf("duplicate terminal reportUpdate: %v", err)
		}
		// Exact duplicate via gRPC ReportUpdate -> OK idempotently.
		if _, err := rpcSrv.ReportUpdate(context.Background(), &agentrpc.ReportUpdateRequest{
			NodeID: "node-u2", AgentToken: "tok-u2", UpdateID: "upd-term-1",
			State: string(agentUpdateStateSucceeded), Version: "v2.0.0", Message: "updated",
		}); err != nil {
			t.Fatalf("duplicate terminal gRPC ReportUpdate: %v", err)
		}
		// Conflicting state after terminal succeeded -> 409 / FailedPrecondition.
		if err := api.reportUpdate("node-u2", "tok-u2", AgentUpdateReport{
			ID: "upd-term-1", State: agentUpdateStateFailed, Version: "v2.0.0", Message: "fail",
		}); err == nil || err.statusCode != http.StatusConflict {
			t.Fatalf("conflicting report got err=%v, want 409", err)
		}
		if _, err := rpcSrv.ReportUpdate(context.Background(), &agentrpc.ReportUpdateRequest{
			NodeID: "node-u2", AgentToken: "tok-u2", UpdateID: "upd-term-1",
			State: string(agentUpdateStateFailed), Version: "v2.0.0", Message: "fail",
		}); status.Code(err) != codes.FailedPrecondition {
			t.Fatalf("conflicting gRPC report got err=%v (code=%v), want FailedPrecondition", err, status.Code(err))
		}
		if err := store.Close(); err != nil {
			t.Fatalf("store.Close: %v", err)
		}

		// Simulate server restart: reload Store from SQLite and replay terminal report.
		loaded, ok, err := loadSQLitePersistedData(dbPath)
		if err != nil || !ok {
			t.Fatalf("loadSQLitePersistedData: ok=%v err=%v", ok, err)
		}
		sdb2, err := openSQLiteStateDB(dbPath, false)
		if err != nil {
			t.Fatalf("reopen SQLite DB: %v", err)
		}
		store2 := newTestStore(t)
		store2.dataPath = dbPath
		store2.stateDB = sdb2
		store2.mu.Lock()
		store2.settings = loaded.Settings
		store2.profiles = loaded.Profiles
		store2.nodes = loaded.Nodes
		store2.mu.Unlock()
		defer func() { _ = store2.Close() }()

		api2 := newAgentAPI(store2, &Hub{clients: map[*websocket.Conn]*hubClient{}})
		if err := api2.reportUpdate("node-u2", "tok-u2", rep); err != nil {
			t.Fatalf("post-restart duplicate terminal reportUpdate failed: %v", err)
		}
	})

	// 3. Delayed terminal report arriving after updateNodeStats auto-reconciled the update -> 200 OK.
	t.Run("terminal_report_after_auto_reconcile", func(t *testing.T) {
		store := newTestStore(t)
		store.mu.Lock()
		store.nodes["node-u3"] = NodeState{Stats: metrics.NodeStats{NodeID: "node-u3", AgentVersion: "v1.0.0", Timestamp: 100}, LastSeen: time.Now()}
		store.profiles["node-u3"] = &NodeProfile{
			ServerID:                 "srv-u3",
			AgentAuthToken:           "tok-u3",
			AlertEnabled:             new(true),
			AgentUpdate:              &AgentUpdateInstruction{ID: "upd-auto-1", Version: "v2.0.0", RequestedAt: time.Now().Unix()},
			AgentUpdateState:         agentUpdateStateRestarting,
			AgentUpdateTargetVersion: "v2.0.0",
			AgentUpdateLeaseUntil:    time.Now().Add(5 * time.Minute).Unix(),
		}
		store.mu.Unlock()

		api := newAgentAPI(store, &Hub{clients: map[*websocket.Conn]*hubClient{}})
		// Agent restarts into v2.0.0 and ingests stats before ReportUpdate arrives.
		if _, err := api.ingest(metrics.NodeStats{NodeID: "node-u3", AgentVersion: "v2.0.0", Timestamp: 110}, "tok-u3"); err != nil {
			t.Fatalf("ingest new version: %v", err)
		}
		// Delayed succeeded report from agent must succeed idempotently.
		if err := api.reportUpdate("node-u3", "tok-u3", AgentUpdateReport{
			ID: "upd-auto-1", State: agentUpdateStateSucceeded, Version: "v2.0.0", Message: "agent done",
		}); err != nil {
			t.Fatalf("delayed reportUpdate after auto-reconcile failed: %v", err)
		}
	})
}

func TestIdempotencyAdminAgentUpdateQueueAndServerSelfUpdateLatch(t *testing.T) {
	// 1. Concurrent QueueAgentUpdate -> exactly 1 queued, rest active, same instruction ID.
	store := newTestStore(t)
	store.mu.Lock()
	store.nodes["node-q1"] = NodeState{Stats: metrics.NodeStats{NodeID: "node-q1", AgentVersion: "v1.0.0"}, LastSeen: time.Now()}
	store.profiles["node-q1"] = &NodeProfile{ServerID: "srv-q1", AlertEnabled: new(true)}
	store.mu.Unlock()

	const workers = 8
	barrier := make(chan struct{})
	statuses := make([]agentUpdateQueueStatus, workers)
	ids := make([]string, workers)
	var wg sync.WaitGroup
	for i := range workers {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			<-barrier
			prof, st, err := store.QueueAgentUpdate("node-q1", AgentUpdateInstruction{
				Version:     "v2.0.0",
				DownloadURL: "https://example.com/agent",
			})
			if err != nil {
				t.Errorf("QueueAgentUpdate #%d err: %v", idx, err)
				return
			}
			statuses[idx] = st
			if prof.AgentUpdate != nil {
				ids[idx] = prof.AgentUpdate.ID
			}
		}(i)
	}
	close(barrier)
	wg.Wait()

	queuedCnt, activeCnt := 0, 0
	for i := range workers {
		switch statuses[i] {
		case agentUpdateQueueQueued:
			queuedCnt++
		case agentUpdateQueueActive:
			activeCnt++
		}
		if ids[i] == "" || ids[i] != ids[0] {
			t.Fatalf("inconsistent queued update IDs: %v", ids)
		}
	}
	if queuedCnt != 1 || activeCnt != workers-1 {
		t.Fatalf("statuses = %v (queued=%d active=%d), want 1 queued and %d active", statuses, queuedCnt, activeCnt, workers-1)
	}

	// 2. Server self-update restartPending latch prevents double-trigger after apply() succeeds,
	// while still allowing retry after a failed apply().
	mgr := &systemUpdateManager{client: updater.NewClient(updater.DefaultRepo, updater.KindServer, "v1.0.0")}
	info := updater.ReleaseInfo{LatestVersion: "v2.0.0", HasUpdate: true}

	// First attempt fails -> must clear updating and NOT latch restartPending.
	resFail, err := mgr.ReserveStart()
	if err != nil {
		t.Fatalf("ReserveStart #1: %v", err)
	}
	failDone := make(chan struct{})
	if err := resFail.Start(info, false, func() error {
		defer close(failDone)
		return errors.New("download timeout")
	}); err != nil {
		t.Fatalf("Start #1: %v", err)
	}
	<-failDone
	// Wait until goroutine updates manager state after apply returns.
	deadline := time.Now().Add(2 * time.Second)
	for {
		mgr.mu.Lock()
		done := !mgr.updating
		mgr.mu.Unlock()
		if done || time.Now().After(deadline) {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}

	// Retry after failure must be allowed, and once apply() succeeds, restartPending must latch!
	resOK, err := mgr.ReserveStart()
	if err != nil {
		t.Fatalf("ReserveStart after failure should succeed, got %v", err)
	}
	// Concurrent second ReserveStart while starting must fail with errSystemUpdateInProgress.
	if _, err := mgr.ReserveStart(); !errors.Is(err, errSystemUpdateInProgress) {
		t.Fatalf("concurrent ReserveStart = %v, want errSystemUpdateInProgress", err)
	}
	var applyRuns atomic.Int32
	okDone := make(chan struct{})
	if err := resOK.Start(info, true, func() error {
		applyRuns.Add(1)
		defer close(okDone)
		return nil
	}); err != nil {
		t.Fatalf("Start #2: %v", err)
	}
	<-okDone
	deadline = time.Now().Add(2 * time.Second)
	for {
		mgr.mu.Lock()
		latched := !mgr.updating && mgr.restartPending
		mgr.mu.Unlock()
		if latched || time.Now().After(deadline) {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	if _, err := mgr.ReserveStart(); !errors.Is(err, errSystemUpdateInProgress) {
		t.Fatalf("post-success ReserveStart = %v, want errSystemUpdateInProgress (restartPending latch)", err)
	}
	mgr.mu.Lock()
	mgr.lastAttemptAt = time.Now()
	mgr.mu.Unlock()
	if view := mgr.View(context.Background(), false); !view.Updating {
		t.Fatalf("expected View().Updating == true while restartPending, got false")
	}
	if got := applyRuns.Load(); got != 1 {
		t.Fatalf("applyRuns = %d, want 1", got)
	}
}

func TestIdempotencyOutboundNotificationsHeadersMessageIDAndPartialRetryDedup(t *testing.T) {
	notifyPartDedup.reset()
	t.Cleanup(notifyPartDedup.reset)

	// 1. Order-independent deterministic batch key generation.
	evA := AlertEvent{NodeID: "n-a", OfflineSince: 1000}
	evB := AlertEvent{NodeID: "n-b", OfflineSince: 2000}
	kAB := buildAlertNoticeIdempotencyKey("告警", "ch-1", []AlertEvent{evA, evB})
	kBA := buildAlertNoticeIdempotencyKey("告警", "ch-1", []AlertEvent{evB, evA})
	kOtherCh := buildAlertNoticeIdempotencyKey("告警", "ch-2", []AlertEvent{evA, evB})
	kRec := buildAlertNoticeIdempotencyKey("恢复通知", "ch-1", []AlertEvent{evA, evB})
	if kAB == "" || kAB != kBA || kAB == kOtherCh || kAB == kRec {
		t.Fatalf("alert idempotency keys mismatch: kAB=%q kBA=%q kOtherCh=%q kRec=%q", kAB, kBA, kOtherCh, kRec)
	}

	r1 := RuleAlertEvent{NodeID: "n-a", EventID: "e1"}
	r2 := RuleAlertEvent{NodeID: "n-b", EventID: "e2"}
	rk12 := buildRuleNoticeIdempotencyKey(ruleNoticeAlert, "rule-1", "ch-1", []RuleAlertEvent{r1, r2})
	rk21 := buildRuleNoticeIdempotencyKey(ruleNoticeAlert, "rule-1", "ch-1", []RuleAlertEvent{r2, r1})
	rkRec := buildRuleNoticeIdempotencyKey(ruleNoticeRecovery, "rule-1", "ch-1", []RuleAlertEvent{r1, r2})
	if rk12 == "" || rk12 != rk21 || rk12 == rkRec {
		t.Fatalf("rule idempotency keys mismatch: rk12=%q rk21=%q rkRec=%q", rk12, rk21, rkRec)
	}

	// 2. Single-chunk webhook retry: same Idempotency-Key & X-Vitals-Idempotency-Key; duplicate after success skipped.
	t.Run("webhook_retry_headers_and_post_success_dedup", func(t *testing.T) {
		var (
			mu    sync.Mutex
			keys  []string
			xkeys []string
			calls int
		)
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			mu.Lock()
			calls++
			c := calls
			keys = append(keys, r.Header.Get("Idempotency-Key"))
			xkeys = append(xkeys, r.Header.Get("X-Vitals-Idempotency-Key"))
			mu.Unlock()
			w.Header().Set("Content-Type", "application/json")
			if c == 1 {
				w.WriteHeader(http.StatusInternalServerError)
				_, _ = w.Write([]byte(`{"code":500,"msg":"transient"}`))
				return
			}
			_, _ = w.Write([]byte(`{"code":0,"msg":"ok"}`))
		}))
		defer srv.Close()

		notifier, err := newNotifier(NotifyChannel{
			ID:      "feishu-1",
			Type:    notifyChannelTypeFeishu,
			Enabled: true,
			Config:  map[string]string{"allow_private": "true"},
			Secrets: map[string]string{"webhook": srv.URL},
		})
		if err != nil {
			t.Fatalf("newNotifier: %v", err)
		}
		msg := NotifyMessage{Text: "Alert body", IdempotencyKey: "feishu-event-abc"}
		if err := notifier.Send(context.Background(), msg); err == nil {
			t.Fatalf("expected attempt 1 to fail with 500")
		}
		if err := notifier.Send(context.Background(), msg); err != nil {
			t.Fatalf("expected attempt 2 to succeed, got %v", err)
		}
		// Duplicate dispatch of exact same message after success must be deduplicated cleanly.
		if err := notifier.Send(context.Background(), msg); err != nil {
			t.Fatalf("expected duplicate dispatch to succeed as no-op, got %v", err)
		}
		mu.Lock()
		defer mu.Unlock()
		if calls != 2 {
			t.Fatalf("calls = %d, want 2 (1 failed + 1 succeeded + 1 deduped)", calls)
		}
		if keys[0] != "feishu-event-abc" || keys[1] != "feishu-event-abc" || xkeys[0] != "feishu-event-abc" || xkeys[1] != "feishu-event-abc" {
			t.Fatalf("unexpected idempotency headers: keys=%v xkeys=%v", keys, xkeys)
		}
	})

	// 3. Multi-chunk Feishu partial-failure retry: chunk 0 succeeds -> chunk 1 fails -> retry sends ONLY chunk 1.
	t.Run("multi_chunk_partial_failure_retry_dedup", func(t *testing.T) {
		var (
			mu   sync.Mutex
			keys []string
		)
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			k := r.Header.Get("Idempotency-Key")
			mu.Lock()
			keys = append(keys, k)
			attempt := len(keys)
			mu.Unlock()
			w.Header().Set("Content-Type", "application/json")
			if attempt == 2 {
				w.WriteHeader(http.StatusInternalServerError)
				_, _ = w.Write([]byte(`{"code":500,"msg":"chunk 1 transient fail"}`))
				return
			}
			_, _ = w.Write([]byte(`{"code":0,"msg":"ok"}`))
		}))
		defer srv.Close()

		notifier, err := newNotifier(NotifyChannel{
			ID:      "feishu-chunk",
			Type:    notifyChannelTypeFeishu,
			Enabled: true,
			Config:  map[string]string{"allow_private": "true"},
			Secrets: map[string]string{"webhook": srv.URL},
		})
		if err != nil {
			t.Fatalf("newNotifier: %v", err)
		}
		longText := strings.Repeat("line-A-0123456789\n", 1200) // >18KB -> 2 chunks
		msg := NotifyMessage{Text: longText, IdempotencyKey: "feishu-multi-1"}
		if err := notifier.Send(context.Background(), msg); err == nil {
			t.Fatalf("expected attempt 1 to fail on chunk 1")
		}
		if err := notifier.Send(context.Background(), msg); err != nil {
			t.Fatalf("expected retry to succeed on chunk 1, got %v", err)
		}
		mu.Lock()
		defer mu.Unlock()
		want := []string{"feishu-multi-1-c0", "feishu-multi-1-c1", "feishu-multi-1-c1"}
		if len(keys) != len(want) || keys[0] != want[0] || keys[1] != want[1] || keys[2] != want[2] {
			t.Fatalf("chunk idempotency keys = %v, want %v (chunk 0 must not be re-sent)", keys, want)
		}
	})

	// 4. Telegram multi-chat partial-failure retry: chat 1001 succeeds, chat 1002 fails -> retry sends ONLY to 1002.
	t.Run("telegram_multi_chat_partial_failure_retry_dedup", func(t *testing.T) {
		var (
			mu          sync.Mutex
			chatCalls   = map[int64]int{}
			chatKeys    = map[int64][]string{}
			fail1002Yet = true
		)
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var body struct {
				ChatID int64 `json:"chat_id"`
			}
			_ = json.NewDecoder(r.Body).Decode(&body)
			k := r.Header.Get("Idempotency-Key")
			mu.Lock()
			chatCalls[body.ChatID]++
			chatKeys[body.ChatID] = append(chatKeys[body.ChatID], k)
			shouldFail := body.ChatID == 1002 && fail1002Yet
			if shouldFail {
				fail1002Yet = false
			}
			mu.Unlock()
			w.Header().Set("Content-Type", "application/json")
			if shouldFail {
				w.WriteHeader(http.StatusInternalServerError)
				_, _ = w.Write([]byte(`{"ok":false,"description":"temporary error"}`))
				return
			}
			_, _ = w.Write([]byte(`{"ok":true}`))
		}))
		defer srv.Close()

		notifier, err := newNotifier(NotifyChannel{
			ID:      "tg-partial",
			Type:    notifyChannelTypeTelegram,
			Enabled: true,
			Config:  map[string]string{"chat_ids": "1001,1002", "api_endpoint": srv.URL, "allow_private": "true"},
			Secrets: map[string]string{"bot_token": "123456:TG_PARTIAL_TOKEN"},
		})
		if err != nil {
			t.Fatalf("newNotifier telegram: %v", err)
		}
		msg := NotifyMessage{Text: "Node offline alert", IdempotencyKey: "tg-ev-1"}
		if err := notifier.Send(context.Background(), msg); err == nil {
			t.Fatalf("expected partial failure on chat 1002")
		}
		if err := notifier.Send(context.Background(), msg); err != nil {
			t.Fatalf("expected retry to succeed for chat 1002, got %v", err)
		}
		mu.Lock()
		defer mu.Unlock()
		if chatCalls[1001] != 1 {
			t.Fatalf("chat 1001 received %d calls, want 1 (must not duplicate on retry)", chatCalls[1001])
		}
		if chatCalls[1002] != 2 {
			t.Fatalf("chat 1002 received %d calls, want 2 (1 failed + 1 retry)", chatCalls[1002])
		}
		if len(chatKeys[1002]) != 2 || chatKeys[1002][0] != "tg-ev-1-u1002-c0" || chatKeys[1002][1] != "tg-ev-1-u1002-c0" {
			t.Fatalf("unexpected chat 1002 idempotency keys: %v", chatKeys[1002])
		}
	})

	// 5. SMTP email retry emits identical deterministic Message-ID & X-Vitals-Idempotency-Key; duplicate after success skipped.
	t.Run("smtp_email_deterministic_message_id_and_dedup", func(t *testing.T) {
		ln, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatalf("net.Listen: %v", err)
		}
		defer func() { _ = ln.Close() }()

		var (
			mu          sync.Mutex
			rawMessages []string
			sessions    int
		)
		go func() {
			for {
				conn, err := ln.Accept()
				if err != nil {
					return
				}
				go func(c net.Conn) {
					defer func() { _ = c.Close() }()
					mu.Lock()
					sessions++
					sessNum := sessions
					mu.Unlock()
					rw := bufio.NewReadWriter(bufio.NewReader(c), bufio.NewWriter(c))
					writeLine := func(line string) {
						_, _ = rw.WriteString(line + "\r\n")
						_ = rw.Flush()
					}
					writeLine("220 mock.smtp ESMTP")
					for {
						line, err := rw.ReadString('\n')
						if err != nil {
							return
						}
						up := strings.ToUpper(strings.TrimSpace(line))
						switch {
						case strings.HasPrefix(up, "EHLO"), strings.HasPrefix(up, "HELO"):
							writeLine("250-mock.smtp")
							writeLine("250 OK")
						case strings.HasPrefix(up, "MAIL FROM:"), strings.HasPrefix(up, "RCPT TO:"):
							writeLine("250 OK")
						case up == "DATA":
							writeLine("354 End data with <CR><LF>.<CR><LF>")
							var data bytes.Buffer
							for {
								dl, err := rw.ReadString('\n')
								if err != nil {
									return
								}
								if strings.TrimRight(dl, "\r\n") == "." {
									break
								}
								data.WriteString(dl)
							}
							mu.Lock()
							rawMessages = append(rawMessages, data.String())
							mu.Unlock()
							if sessNum == 1 {
								writeLine("451 temporary local problem")
							} else {
								writeLine("250 OK queued")
							}
						case up == "QUIT":
							writeLine("221 Bye")
							return
						default:
							writeLine("250 OK")
						}
					}
				}(conn)
			}
		}()

		host, portStr, _ := net.SplitHostPort(ln.Addr().String())
		notifier, err := newNotifier(NotifyChannel{
			ID:      "smtp-idemp",
			Type:    notifyChannelTypeEmail,
			Enabled: true,
			Config: map[string]string{
				"host":          host,
				"port":          portStr,
				"security":      "none",
				"from":          "vitals@alerts.example.com",
				"to":            "ops@example.com",
				"allow_private": "true",
			},
		})
		if err != nil {
			t.Fatalf("newNotifier email: %v", err)
		}
		msg := NotifyMessage{Text: "Server Offline\nNode edge-1 is offline", IdempotencyKey: "email-key-1"}
		if err := notifier.Send(context.Background(), msg); err == nil {
			t.Fatalf("expected SMTP attempt 1 to fail with 451")
		}
		if err := notifier.Send(context.Background(), msg); err != nil {
			t.Fatalf("expected SMTP attempt 2 to succeed, got %v", err)
		}
		// Duplicate dispatch after success must be deduplicated cleanly.
		if err := notifier.Send(context.Background(), msg); err != nil {
			t.Fatalf("expected duplicate email dispatch to no-op cleanly, got %v", err)
		}

		mu.Lock()
		defer mu.Unlock()
		if len(rawMessages) != 2 || sessions != 2 {
			t.Fatalf("sessions=%d rawMessages=%d, want 2 (1 failed + 1 succeeded + 1 deduped)", sessions, len(rawMessages))
		}
		wantMsgID := "Message-ID: <vitals-email-key-1@alerts.example.com>\r\n"
		wantIdemp := "X-Vitals-Idempotency-Key: email-key-1\r\n"
		for i, raw := range rawMessages {
			if !strings.Contains(raw, wantMsgID) {
				t.Fatalf("email attempt #%d missing deterministic %q in:\n%s", i+1, wantMsgID, raw)
			}
			if !strings.Contains(raw, wantIdemp) {
				t.Fatalf("email attempt #%d missing %q in:\n%s", i+1, wantIdemp, raw)
			}
		}
	})
}

func TestIdempotencyIngestGPUCollectedZeroToTrueNotDropped(t *testing.T) {
	store := &Store{
		nodes:           map[string]NodeState{},
		profiles:        map[string]*NodeProfile{},
		alerted:         map[string]AlertedState{},
		offlineSessions: map[string]OfflineSessionState{},
		alertStates:     map[string]RuleAlertState{},
	}
	const nodeID = "node-gpu-flip"
	ts := time.Now().Unix()

	// Packet 1: GPU probe not yet collected (GPUCollected=false, len(GPU)=0).
	pkt1 := metrics.NodeStats{
		NodeID:       nodeID,
		Hostname:     "gpu-host",
		Timestamp:    ts,
		UptimeSec:    100,
		GPUCollected: false,
	}
	if _, _, err := store.updateNodeStats(pkt1); err != nil {
		t.Fatalf("pkt1 updateNodeStats: %v", err)
	}
	if store.nodes[nodeID].Stats.GPUCollected {
		t.Fatalf("expected GPUCollected=false after pkt1")
	}

	// Packet 2: Same timestamp, GPU probe completes with 0 GPUs (GPUCollected=true, len(GPU)=0).
	pkt2 := pkt1
	pkt2.GPUCollected = true
	if isDuplicateNodeStatsPacket(store.nodes[nodeID].Stats, pkt2) {
		t.Fatalf("expected GPUCollected false->true transition with 0 GPUs not to be treated as duplicate")
	}
	if _, _, err := store.updateNodeStats(pkt2); err != nil {
		t.Fatalf("pkt2 updateNodeStats: %v", err)
	}
	if !store.nodes[nodeID].Stats.GPUCollected {
		t.Fatalf("expected GPUCollected=true after pkt2")
	}

	// Packet 3: Identical replay of pkt2 must now be deduplicated.
	if !isDuplicateNodeStatsPacket(store.nodes[nodeID].Stats, pkt2) {
		t.Fatalf("expected identical replay of pkt2 (GPUCollected=true, 0 GPUs) to be deduplicated")
	}
}

func TestIdempotencyIngestStalePreRebootMaxUint64UptimeNoOverflow(t *testing.T) {
	store := &Store{
		nodes:           map[string]NodeState{},
		profiles:        map[string]*NodeProfile{},
		alerted:         map[string]AlertedState{},
		offlineSessions: map[string]OfflineSessionState{},
		alertStates:     map[string]RuleAlertState{},
	}
	const nodeID = "node-uptime-overflow"
	baseTS := int64(1_700_000_000)

	// Seed node with extreme UptimeSec near math.MaxUint64.
	if _, _, err := store.updateNodeStats(metrics.NodeStats{
		NodeID:    nodeID,
		Hostname:  "edge-max",
		Timestamp: baseTS,
		UptimeSec: math.MaxUint64 - 10,
		CPU:       metrics.CPUInfo{UsagePercent: 40},
	}); err != nil {
		t.Fatalf("seed updateNodeStats: %v", err)
	}

	// Older timestamp (>30s step back) with small UptimeSec (post-reboot / normal reset):
	// must NOT overflow prev.UptimeSec+elapsedSec+60 into falsely rejecting as stalePreReboot.
	if _, _, err := store.updateNodeStats(metrics.NodeStats{
		NodeID:    nodeID,
		Hostname:  "edge-max",
		Timestamp: baseTS - 50,
		UptimeSec: 100,
		CPU:       metrics.CPUInfo{UsagePercent: 75},
	}); err != nil {
		t.Fatalf("post-reboot updateNodeStats: %v", err)
	}
	if got := store.nodes[nodeID].Stats; got.UptimeSec != 100 || got.CPU.UsagePercent != 75 {
		t.Fatalf("expected post-reboot packet accepted without uint64 overflow, got uptime=%d cpu=%.1f", got.UptimeSec, got.CPU.UsagePercent)
	}

	// Genuinely stale pre-reboot packet (older timestamp AND much higher uptime) must still be rejected.
	if _, _, err := store.updateNodeStats(metrics.NodeStats{
		NodeID:    nodeID,
		Hostname:  "edge-max",
		Timestamp: baseTS - 100,
		UptimeSec: 5000,
		CPU:       metrics.CPUInfo{UsagePercent: 12},
	}); err != nil {
		t.Fatalf("stale pre-reboot updateNodeStats: %v", err)
	}
	if got := store.nodes[nodeID].Stats; got.UptimeSec != 100 || got.CPU.UsagePercent != 75 {
		t.Fatalf("expected genuinely stale pre-reboot packet rejected, got uptime=%d cpu=%.1f", got.UptimeSec, got.CPU.UsagePercent)
	}
}
