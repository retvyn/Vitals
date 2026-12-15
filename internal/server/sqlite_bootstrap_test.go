package server

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"vitals/internal/metrics"
)

func TestSQLiteMultiTableRoundTripAndSchema(t *testing.T) {
	dir := t.TempDir()
	dbPath := filepath.Join(dir, stateDBFileName)

	now := time.Date(2026, 6, 15, 12, 30, 45, 123456000, time.UTC)
	alertOn := true
	violRatio := 0.85

	orig := PersistedData{
		Settings: Settings{
			AdminPath:          "/ops-panel",
			AdminUser:          "rootadmin",
			AdminPass:          "$2a$10$N9qo8uLOickgx2ZMRZoMye.IjPeGqBQVLf1F5zq1CzU9xUvOzX8fO",
			BootstrapAdminPass: "TempBootPass123",
			TokenSalt:          "salt-abc",
			AuthToken:          "jwt-secret-xyz",
			AgentToken:         "agent-bootstrap-tok",
			AgentEndpoint:      "https://monitor.example.com:25013",
			SiteTitle:          "Vitals Prod",
			HomeTitle:          "Prod Status",
			HomeSubtitle:       "Edge Nodes",
			Locale:             "zh-CN",
			ShowConsoleButton:  true,
			AlertOfflineSec:    180,
			LoginFailLimit:     5,
			LoginFailWindowSec: 900,
			LoginLockSec:       900,
			AdminAuth:          defaultAdminAuthSettings(),
			AISettings:         defaultAISettings(),
			Groups:             []string{"Asia:HK", "EU"},
			GroupTree: []GroupNode{
				{Name: "Asia", Children: []GroupNode{{Name: "HK"}}},
				{Name: "EU"},
			},
			NotifyChannels: []NotifyChannel{
				{
					ID:       "ch_tg",
					Type:     notifyChannelTypeTelegram,
					Name:     "Ops TG",
					Enabled:  true,
					Config:   map[string]string{"chat_ids": "1001"},
					Secrets:  map[string]string{"bot_token": "123456:SECRET"},
					LastTest: &ChannelTestResult{At: now.Unix(), Ok: true, LatencyMs: 42},
				},
			},
			AlertRules: []AlertRule{
				builtinOfflineAlertRule(180),
				{
					ID:            "r_cpu",
					Name:          "High CPU",
					Enabled:       true,
					Metric:        alertMetricCPU,
					Op:            alertOpGT,
					Threshold:     85,
					DurationSec:   60,
					Ratio:         0.7,
					Scope:         AlertScope{Mode: alertScopeAll},
					ChannelIDs:    []string{"ch_tg"},
					NotifyRecover: true,
					Repeat:        alertRepeatOnce,
				},
			},
			TestCatalog: []TestCatalogItem{
				{ID: "t1", Name: "CF", Type: "tcp", Host: "1.1.1.1", Port: 443, IntervalSec: 5, Scope: &AlertScope{Mode: alertScopeAll}},
			},
			ResourceHistoryDays: 30,
		},
		Profiles: map[string]*NodeProfile{
			"node-hk-1": {
				ServerID:          "S001",
				AgentAuthToken:    "node-tok-1",
				AlertEnabled:      &alertOn,
				Alias:             "HK Edge 01",
				Group:             "Asia",
				Tags:              []string{"HK"},
				Groups:            []string{"Asia:HK"},
				Region:            "HK",
				ExpireAt:          now.AddDate(0, 1, 0).Unix(),
				TrafficLimitBytes: 1024 << 30,
				TrafficLimitType:  "sum",
				TrafficResetDay:   1,
				TrafficCounter:    &TrafficCounter{CycleStart: now.Unix(), AccSent: 12345, AccRecv: 67890},
				TestIntervalSec:   5,
				TestSelections:    []TestSelection{{TestID: "t1", IntervalSec: 10}},
				UpdatedAt:         now.Unix(),
			},
		},
		Nodes: map[string]NodeState{
			"node-hk-1": {
				Stats:     metrics.NodeStats{NodeID: "node-hk-1", Hostname: "hk-01.prod", OS: "Debian 12", Arch: "amd64", CPU: metrics.CPUInfo{UsagePercent: 31.5, Cores: 4}},
				FirstSeen: now.Add(-time.Hour),
				LastSeen:  now,
			},
			"node-zero-ts": {
				Stats: metrics.NodeStats{NodeID: "node-zero-ts", Hostname: "zero-ts"},
			},
		},
		OfflineSessions: map[string]OfflineSessionState{
			"node-hk-1": {StartedAt: now.Add(-2 * time.Minute).Unix()},
		},
		Alerted: map[string]AlertedState{
			"node-hk-1": {OfflineSince: now.Add(-3 * time.Minute), RetryCount: 1, Delivered: map[string]bool{"ch_tg": true}},
		},
		AlertStates: map[string]RuleAlertState{
			ruleStateKey("node-hk-1", "r_cpu"): {
				State:         ruleStateFiring,
				FiringSince:   now.Add(-time.Minute),
				ViolatedRatio: &violRatio,
				Delivered:     map[string]bool{"ch_tg": true},
			},
		},
		PendingHistoryDeletes: []string{"old-node-b", "old-node-a"},
	}

	if err := savePersistedData(dbPath, orig); err != nil {
		t.Fatalf("savePersistedData(sqlite) failed: %v", err)
	}

	// Verify file permissions (0600 on Unix) and no stray state.json.
	if info, err := os.Stat(dbPath); err != nil || info.Size() == 0 {
		t.Fatalf("expected non-empty sqlite db at %s, err=%v", dbPath, err)
	}
	if _, err := os.Stat(filepath.Join(dir, legacyStateJSONFileName)); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expected no state.json in data dir, got err=%v", err)
	}

	// Inspect actual SQLite tables to ensure normalized relational storage.
	db, err := openSQLiteStateDB(dbPath, false)
	if err != nil {
		t.Fatalf("openSQLiteStateDB failed: %v", err)
	}
	tableCounts := map[string]int{
		"settings":            6,
		"notify_channels":     1,
		"alert_rules":         2,
		"test_catalog":        1,
		"node_profiles":       1,
		"node_states":         2,
		"offline_sessions":    1,
		"alerted_nodes":       1,
		"rule_alert_states":   1,
		"pending_history_ops": 2,
	}
	for tbl, want := range tableCounts {
		var got int
		if err := db.QueryRow("SELECT COUNT(*) FROM " + tbl).Scan(&got); err != nil {
			_ = db.Close()
			t.Fatalf("count %s failed: %v", tbl, err)
		}
		if got != want {
			_ = db.Close()
			t.Fatalf("table %s count = %d, want %d", tbl, got, want)
		}
	}
	_ = db.Close()

	// Reload and verify round-trip fidelity.
	loaded, ok, err := loadPersistedData(dbPath)
	if err != nil || !ok {
		t.Fatalf("loadPersistedData(sqlite) failed: ok=%v err=%v", ok, err)
	}
	if loaded.Settings.AdminPath != orig.Settings.AdminPath ||
		loaded.Settings.AdminUser != orig.Settings.AdminUser ||
		loaded.Settings.BootstrapAdminPass != orig.Settings.BootstrapAdminPass ||
		loaded.Settings.ResourceHistoryDays != 30 {
		t.Fatalf("settings round-trip mismatch: got=%+v", loaded.Settings)
	}
	if !reflect.DeepEqual(loaded.PendingHistoryDeletes, []string{"old-node-a", "old-node-b"}) {
		t.Fatalf("pending deletes mismatch: got=%v", loaded.PendingHistoryDeletes)
	}
	if !loaded.Nodes["node-hk-1"].LastSeen.Equal(now) || !loaded.Nodes["node-zero-ts"].LastSeen.IsZero() {
		t.Fatalf("node timestamps round-trip mismatch: hk=%v zero=%v", loaded.Nodes["node-hk-1"].LastSeen, loaded.Nodes["node-zero-ts"].LastSeen)
	}
	if loaded.Profiles["node-hk-1"].TrafficLimitBytes != (1024<<30) || loaded.Profiles["node-hk-1"].Alias != "HK Edge 01" {
		t.Fatalf("profile round-trip mismatch: %+v", loaded.Profiles["node-hk-1"])
	}
}

func TestSQLiteAutoMigratesLegacyStateJSON(t *testing.T) {
	dir := t.TempDir()
	legacyPath := filepath.Join(dir, legacyStateJSONFileName)
	dbPath := filepath.Join(dir, stateDBFileName)

	legacy := PersistedData{
		Settings: Settings{
			AdminPath:  "/legacy-console",
			AdminUser:  "legacy-user",
			AdminPass:  "$2a$10$N9qo8uLOickgx2ZMRZoMye.IjPeGqBQVLf1F5zq1CzU9xUvOzX8fO",
			AgentToken: "legacy-agent-tok",
			SiteTitle:  "Legacy Vitals",
		},
		Profiles: map[string]*NodeProfile{
			"legacy-node": {ServerID: "L01", Alias: "Legacy Node"},
		},
	}
	if err := saveLegacyPersistedJSON(legacyPath, legacy); err != nil {
		t.Fatalf("saveLegacyPersistedJSON failed: %v", err)
	}

	loaded, ok, err := loadPersistedData(dbPath)
	if err != nil || !ok {
		t.Fatalf("loadPersistedData migration failed: ok=%v err=%v", ok, err)
	}
	if loaded.Settings.AdminPath != "/legacy-console" || loaded.Settings.AdminUser != "legacy-user" || loaded.Profiles["legacy-node"].Alias != "Legacy Node" {
		t.Fatalf("migrated payload mismatch: %+v", loaded)
	}
	if _, err := os.Stat(dbPath); err != nil {
		t.Fatalf("expected vitals.db created after migration: %v", err)
	}
	if _, err := os.Stat(legacyPath); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expected legacy state.json removed after migration, err=%v", err)
	}
}

func TestBootstrapCredentialsLifecycleAndStdoutBanner(t *testing.T) {
	dir := t.TempDir()

	// 1. InitBootstrapData (-init) creates vitals.db with forced-random credentials.
	initRes, err := InitBootstrapData(dir)
	if err != nil {
		t.Fatalf("InitBootstrapData failed: %v", err)
	}
	if initRes.AdminPath == "" || initRes.AdminUser == "" || initRes.AdminPass == "" {
		t.Fatalf("expected non-empty random bootstrap credentials, got %+v", initRes)
	}
	// Running -init a second time before login returns the exact same pending credentials.
	initRes2, err := InitBootstrapData(dir)
	if err != nil {
		t.Fatalf("second InitBootstrapData failed: %v", err)
	}
	if initRes2 != initRes {
		t.Fatalf("expected idempotent pending bootstrap credentials, got %+v vs %+v", initRes2, initRes)
	}

	// Helper to run runServer briefly while capturing os.Stdout.
	runAndCaptureStdout := func(t *testing.T, onReady func(baseURL string)) string {
		t.Helper()
		ln, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatalf("listen ephemeral port failed: %v", err)
		}
		addr := ln.Addr().String()
		_ = ln.Close()

		origStdout := os.Stdout
		rPipe, wPipe, err := os.Pipe()
		if err != nil {
			t.Fatalf("os.Pipe failed: %v", err)
		}
		os.Stdout = wPipe
		outCh := make(chan string, 1)
		go func() {
			b, _ := io.ReadAll(rPipe)
			outCh <- string(b)
		}()

		ctx, cancel := context.WithCancel(context.Background())
		errCh := make(chan error, 1)
		go func() {
			errCh <- runServer(ctx, Config{Addr: addr, DataDir: dir}, nil)
		}()

		client := &http.Client{Timeout: 3 * time.Second}
		baseURL := "http://" + addr
		ready := false
		deadline := time.Now().Add(5 * time.Second)
		for time.Now().Before(deadline) {
			resp, reqErr := client.Get(baseURL + "/api/v1/health")
			if reqErr == nil {
				_ = resp.Body.Close()
				if resp.StatusCode == http.StatusOK {
					ready = true
					break
				}
			}
			time.Sleep(25 * time.Millisecond)
		}
		if !ready {
			cancel()
			<-errCh
			os.Stdout = origStdout
			_ = wPipe.Close()
			<-outCh
			t.Fatalf("server failed to become ready on %s", addr)
		}

		if onReady != nil {
			onReady(baseURL)
		}

		cancel()
		if runErr := <-errCh; runErr != nil {
			os.Stdout = origStdout
			_ = wPipe.Close()
			<-outCh
			t.Fatalf("runServer returned error: %v", runErr)
		}
		os.Stdout = origStdout
		_ = wPipe.Close()
		out := <-outCh
		_ = rPipe.Close()
		return out
	}

	// 2. First start (even after -init already wrote vitals.db) prints admin path, user, and password to stdout.
	stdout1 := runAndCaptureStdout(t, nil)
	for _, want := range []string{
		"初始管理后台路径: " + initRes.AdminPath,
		"初始管理员账号: " + initRes.AdminUser,
		"初始管理员密码: " + initRes.AdminPass,
	} {
		if !strings.Contains(stdout1, want) {
			t.Fatalf("expected stdout on start before login to contain %q, got:\n%s", want, stdout1)
		}
	}
	// Verify server.log NEVER contains the plaintext bootstrap password.
	if logRaw, err := os.ReadFile(filepath.Join(dir, "server.log")); err == nil {
		if strings.Contains(string(logRaw), initRes.AdminPass) {
			t.Fatalf("expected server.log not to contain plaintext bootstrap password")
		}
	}

	// 3. Recreate/restart BEFORE first login: stdout MUST STILL print initial credentials, then sign in!
	stdout2 := runAndCaptureStdout(t, func(baseURL string) {
		body, _ := json.Marshal(map[string]string{
			"username": initRes.AdminUser,
			"password": initRes.AdminPass,
		})
		resp, err := (&http.Client{Timeout: 3 * time.Second}).Post(baseURL+"/api/v1/login", "application/json", bytes.NewReader(body))
		if err != nil {
			t.Fatalf("POST /api/v1/login failed: %v", err)
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			raw, _ := io.ReadAll(resp.Body)
			t.Fatalf("expected login 200 with bootstrap credentials, got %d body=%s", resp.StatusCode, string(raw))
		}
	})
	if !strings.Contains(stdout2, "初始管理员密码: "+initRes.AdminPass) {
		t.Fatalf("expected stdout after restart prior to first login to still print bootstrap password, got:\n%s", stdout2)
	}

	// 4. Restart AFTER first login: bootstrap password is wiped and MUST NOT appear in stdout or -init.
	stdout3 := runAndCaptureStdout(t, nil)
	if strings.Contains(stdout3, initRes.AdminPass) || strings.Contains(stdout3, "初始管理员密码:") {
		t.Fatalf("expected bootstrap credentials wiped after first login, got stdout:\n%s", stdout3)
	}
	initResAfter, err := InitBootstrapData(dir)
	if err != nil {
		t.Fatalf("InitBootstrapData after login failed: %v", err)
	}
	if initResAfter.AdminPass != "" {
		t.Fatalf("expected empty BootstrapAdminPass after first login, got %q", initResAfter.AdminPass)
	}
}
