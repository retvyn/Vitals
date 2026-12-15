package server

import (
	"context"
	"encoding/json"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"vitals/internal/metrics"
	"vitals/internal/server/history"

	"github.com/gorilla/websocket"
)

func TestPublicHistoryRange6HAndProbesOverview6H(t *testing.T) {
	t.Parallel()

	now := time.Now().UTC().Truncate(time.Second)
	key, from, to, err := parsePublicHistoryRange("6h", now)
	if err != nil || key != "6h" || to.Sub(from) != 6*time.Hour {
		t.Fatalf("parsePublicHistoryRange(6h) = (%q, %v, %v, %v), want 6h window", key, from, to, err)
	}

	store := newTestStore(t)
	hm, err := history.OpenManager(t.TempDir(), history.DefaultResourceRetentionDays)
	if err != nil {
		t.Fatalf("OpenManager failed: %v", err)
	}
	defer hm.Close()
	store.historyManager = hm

	lat := 12.5
	nodeID := "node-6h"
	store.settings.TestCatalog = []TestCatalogItem{
		{ID: "probe-cf", Name: "Cloudflare Edge", Type: "tcp", Host: "1.1.1.1", Port: 443, IntervalSec: 5},
	}
	if _, _, err := store.updateNodeStats(metrics.NodeStats{
		NodeID:              nodeID,
		Hostname:            "edge-6h",
		NetworkTestsChanged: true,
		NetworkTests: []metrics.NetworkTestResult{
			{Name: "Cloudflare Edge", Type: "tcp", Host: "1.1.1.1", Port: 443, Status: "ok", LatencyMs: &lat, PacketLoss: 0, CheckedAt: now.Add(-10 * time.Second).Unix()},
		},
	}); err != nil {
		t.Fatalf("updateNodeStats failed: %v", err)
	}
	if err := hm.NetworkStore().AppendBatch(nodeID, []metrics.NetworkTestResult{
		{Name: "Cloudflare Edge", Type: "tcp", Host: "1.1.1.1", Port: 443, Status: "ok", LatencyMs: &lat, PacketLoss: 0, CheckedAt: now.Add(-10 * time.Second).Unix()},
	}, now); err != nil {
		t.Fatalf("AppendBatch failed: %v", err)
	}
	store.profiles[nodeID] = &NodeProfile{Alias: "Edge 6H"}

	webRoot, err := fs.Sub(webFS, "web")
	if err != nil {
		t.Fatalf("fs.Sub failed: %v", err)
	}
	cfg := Config{JWTSecret: "test-jwt-6h"}
	creds := store.Credentials()
	adminToken, _, err := generateToken(cfg.JWTSecret, creds.AdminUser, creds.TokenSalt)
	if err != nil {
		t.Fatalf("generateToken failed: %v", err)
	}
	hub := &Hub{clients: make(map[*websocket.Conn]*hubClient)}
	publicMux, adminMux, err := newRouteMuxes(routeDeps{
		cfg:     cfg,
		store:   store,
		hub:     hub,
		webRoot: webRoot,
	})
	if err != nil {
		t.Fatalf("newRouteMuxes failed: %v", err)
	}

	// 1. Public node history accepts range=6h (fixes "invalid range").
	rec := httptest.NewRecorder()
	publicMux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/public/nodes/"+nodeID+"/history?range=6h", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET public node history?range=6h = %d body=%s", rec.Code, rec.Body.String())
	}
	var histResp PublicNodeHistoryResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &histResp); err != nil {
		t.Fatalf("unmarshal public history: %v", err)
	}
	if histResp.RangeKey != "6h" || histResp.To-histResp.From != int64(6*time.Hour/time.Second) {
		t.Fatalf("unexpected public history 6h response: %+v", histResp)
	}
	if histResp.Tests["Cloudflare Edge"] == nil || len(histResp.Tests) != 1 {
		t.Fatalf("expected public history keyed only by display probe name \"Cloudflare Edge\", got keys=%v", histResp.Tests)
	}
	var rawDecoded any
	if err := json.Unmarshal(rec.Body.Bytes(), &rawDecoded); err != nil {
		t.Fatalf("unmarshal raw public history JSON: %v", err)
	}
	var walkPublicHistory func(v any)
	walkPublicHistory = func(v any) {
		switch x := v.(type) {
		case map[string]any:
			for k, val := range x {
				kl := strings.ToLower(k)
				if kl == "host" || kl == "port" || kl == "type" {
					t.Fatalf("sensitive probe metadata key %q leaked in public history response: %s", k, rec.Body.String())
				}
				for _, leak := range []string{"1.1.1.1", "443", "tcp|"} {
					if strings.Contains(kl, leak) {
						t.Fatalf("sensitive probe metadata %q leaked in public history key %q: %s", leak, k, rec.Body.String())
					}
				}
				walkPublicHistory(val)
			}
		case []any:
			for _, item := range x {
				walkPublicHistory(item)
			}
		case string:
			sl := strings.ToLower(x)
			for _, leak := range []string{"1.1.1.1", "443", "tcp|"} {
				if strings.Contains(sl, leak) {
					t.Fatalf("sensitive probe metadata %q leaked in public history string %q: %s", leak, x, rec.Body.String())
				}
			}
		}
	}
	walkPublicHistory(rawDecoded)

	// 2. Admin probes overview accepts range=6h and keeps its cache slot distinct from range=7d.
	for _, wantRange := range []string{"6h", "7d", "6h"} {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/admin/probes/overview?range="+wantRange, nil)
		req.Header.Set("Authorization", "Bearer "+adminToken)
		ovRec := httptest.NewRecorder()
		adminMux.ServeHTTP(ovRec, req)
		if ovRec.Code != http.StatusOK {
			t.Fatalf("GET admin probes overview?range=%s = %d body=%s", wantRange, ovRec.Code, ovRec.Body.String())
		}
		var ov ProbesOverviewResponse
		if err := json.Unmarshal(ovRec.Body.Bytes(), &ov); err != nil {
			t.Fatalf("unmarshal probes overview(%s): %v", wantRange, err)
		}
		if ov.RangeKey != wantRange {
			t.Fatalf("probes overview range_key=%q want %q (slot collision!)", ov.RangeKey, wantRange)
		}
	}
}

func TestPublicSnapshotRedactsProbeSensitiveFieldsWithoutMutatingAdmin(t *testing.T) {
	t.Parallel()

	store := newTestStore(t)
	now := time.Now()
	lat := 8.4
	store.nodes["n-probe"] = NodeState{
		Stats: metrics.NodeStats{
			NodeID:     "n-probe",
			Hostname:   "host-1",
			PublicIPv6: "2001:db8::99",
			NetworkTests: []metrics.NetworkTestResult{
				{
					Name:       "Internal Edge",
					Type:       "tcp",
					Host:       "203.0.113.55",
					Port:       8443,
					Status:     "ok",
					LatencyMs:  &lat,
					PacketLoss: 0,
					Error:      "dial tcp 203.0.113.55:8443: i/o timeout",
					CheckedAt:  now.Unix(),
				},
			},
		},
		LastSeen: now,
	}

	pub := store.Snapshot()
	if len(pub) != 1 || len(pub[0].Stats.NetworkTests) != 1 {
		t.Fatalf("unexpected public snapshot: %+v", pub)
	}
	pubNT := pub[0].Stats.NetworkTests[0]
	if pubNT.Name != "Internal Edge" || pubNT.Status != "ok" || pubNT.LatencyMs == nil || *pubNT.LatencyMs != lat {
		t.Fatalf("public probe metric fields unexpectedly altered: %+v", pubNT)
	}
	if pubNT.Type != "" || pubNT.Host != "" || pubNT.Port != 0 || pubNT.Error != "" {
		t.Fatalf("sensitive probe metadata leaked in public snapshot: %+v", pubNT)
	}

	// Admin snapshot must retain full probe protocol/host/port/error intact.
	adm := store.AdminSnapshot()
	if len(adm) != 1 || len(adm[0].Stats.NetworkTests) != 1 {
		t.Fatalf("unexpected admin snapshot: %+v", adm)
	}
	admNT := adm[0].Stats.NetworkTests[0]
	if admNT.Type != "tcp" || admNT.Host != "203.0.113.55" || admNT.Port != 8443 || admNT.Error == "" {
		t.Fatalf("admin probe metadata was mutated by public redaction: %+v", admNT)
	}
}

func TestLegacyHideFromDisplayProfileLoadsCleanlyAndRemainsVisible(t *testing.T) {
	t.Parallel()

	store := newTestStore(t)
	now := time.Now()
	nodeID := "legacy-hidden"
	store.nodes[nodeID] = NodeState{Stats: metrics.NodeStats{NodeID: nodeID, Hostname: "legacy"}, LastSeen: now}
	store.profiles[nodeID] = &NodeProfile{Alias: "Legacy Node"}

	dbPath := filepath.Join(t.TempDir(), stateDBFileName)
	if err := savePersistedData(dbPath, store.snapshotPersistedLocked()); err != nil {
		t.Fatalf("savePersistedData failed: %v", err)
	}
	// Inject legacy hide_from_display:true directly into SQLite profile_json.
	db, err := openSQLiteStateDB(dbPath, false)
	if err != nil {
		t.Fatalf("openSQLiteStateDB failed: %v", err)
	}
	if _, err := db.ExecContext(context.Background(),
		`UPDATE node_profiles SET profile_json = ? WHERE node_id = ?`,
		`{"alias":"Legacy Node","hide_from_display":true}`, nodeID,
	); err != nil {
		_ = closeSQLiteStateDB(db)
		t.Fatalf("inject legacy profile_json failed: %v", err)
	}
	_ = closeSQLiteStateDB(db)

	loaded, ok, err := loadPersistedData(dbPath)
	if err != nil || !ok || loaded.Profiles[nodeID] == nil || loaded.Profiles[nodeID].Alias != "Legacy Node" {
		t.Fatalf("legacy hide_from_display profile failed to load cleanly: ok=%v err=%v profile=%+v", ok, err, loaded.Profiles[nodeID])
	}
	store.profiles = loaded.Profiles
	if pub := store.Snapshot(); len(pub) != 1 || pub[0].Stats.NodeID != nodeID {
		t.Fatalf("expected legacy hide_from_display node to remain visible on public Snapshot(), got %+v", pub)
	}
}

func TestPublicURLSettingPersistenceImportAndLoginConfigFallback(t *testing.T) {
	t.Parallel()

	store := newTestStore(t)
	// 1. Neither configured -> login config omits public_url.
	if _, has := buildAdminLoginConfig(store)["public_url"]; has {
		t.Fatalf("expected no public_url in login config when unset")
	}

	// 2. AgentEndpoint configured (including unbracketed IPv6) -> normalized & used as default public_url.
	rawAgent := "http://240e:390:100::1:25013"
	view, err := store.UpdateSettings(SettingsUpdate{AgentEndpoint: &rawAgent})
	if err != nil {
		t.Fatalf("UpdateSettings(AgentEndpoint) failed: %v", err)
	}
	wantAgent := "http://[240e:390:100::1]:25013"
	if view.AgentEndpoint != wantAgent {
		t.Fatalf("AgentEndpoint = %q, want %q", view.AgentEndpoint, wantAgent)
	}
	if got := buildAdminLoginConfig(store)["public_url"]; got != wantAgent {
		t.Fatalf("login config public_url fallback = %v, want %q", got, wantAgent)
	}

	// 3. Dedicated PublicURL overrides AgentEndpoint in login config, persists to SQLite, and round-trips Export/Import.
	rawPub := "https://status.example.com/public"
	view, err = store.UpdateSettings(SettingsUpdate{PublicURL: &rawPub})
	if err != nil {
		t.Fatalf("UpdateSettings(PublicURL) failed: %v", err)
	}
	if view.PublicURL != rawPub {
		t.Fatalf("PublicURL = %q, want %q", view.PublicURL, rawPub)
	}
	if got := buildAdminLoginConfig(store)["public_url"]; got != rawPub {
		t.Fatalf("login config public_url override = %v, want %q", got, rawPub)
	}

	dbPath := filepath.Join(t.TempDir(), stateDBFileName)
	if err := savePersistedData(dbPath, store.snapshotPersistedLocked()); err != nil {
		t.Fatalf("savePersistedData failed: %v", err)
	}
	loaded, ok, err := loadPersistedData(dbPath)
	if err != nil || !ok || loaded.Settings.PublicURL != rawPub {
		t.Fatalf("SQLite reload PublicURL = %q (ok=%v err=%v), want %q", loaded.Settings.PublicURL, ok, err, rawPub)
	}

	exported := store.ExportConfig()
	if exported.Settings.PublicURL != rawPub {
		t.Fatalf("ExportConfig PublicURL = %q, want %q", exported.Settings.PublicURL, rawPub)
	}
	emptyPub := ""
	if _, err := store.UpdateSettings(SettingsUpdate{PublicURL: &emptyPub}); err != nil {
		t.Fatalf("clearing PublicURL failed: %v", err)
	}
	if got := buildAdminLoginConfig(store)["public_url"]; got != wantAgent {
		t.Fatalf("after clearing PublicURL, expected fallback to AgentEndpoint %q, got %v", wantAgent, got)
	}
	if imported, err := store.ImportConfig(exported); err != nil || imported.PublicURL != rawPub {
		t.Fatalf("ImportConfig PublicURL = %q (err=%v), want %q", imported.PublicURL, err, rawPub)
	}

	// 4. Reject invalid PublicURL schemes/queries.
	for _, bad := range []string{"javascript:alert(1)", "ftp://status.example.com", "https://status.example.com?a=1"} {
		b := bad
		if _, err := store.UpdateSettings(SettingsUpdate{PublicURL: &b}); err == nil {
			t.Fatalf("expected UpdateSettings(PublicURL=%q) to fail", bad)
		}
	}
}
