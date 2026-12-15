package server

import (
	"bytes"
	"encoding/json"
	"io/fs"
	"log"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"vitals/internal/metrics"

	"github.com/gorilla/websocket"
)

func TestRuntimeObservabilityHealthInvariantsAndRequestID(t *testing.T) {
	store := newTestStore(t)
	hub := &Hub{clients: map[*websocket.Conn]*hubClient{}}
	webRoot, err := fs.Sub(webFS, "web")
	if err != nil {
		t.Fatalf("fs.Sub web: %v", err)
	}
	pubMux, _, err := newRouteMuxes(routeDeps{
		cfg:     Config{JWTSecret: "test-jwt-secret"},
		store:   store,
		hub:     hub,
		webRoot: webRoot,
	})
	if err != nil {
		t.Fatalf("newRouteMuxes: %v", err)
	}

	t.Run("default_health_and_generated_request_id", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/health", nil)
		rec := httptest.NewRecorder()
		pubMux.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		reqID := rec.Header().Get("X-Request-Id")
		if reqID == "" {
			t.Fatalf("expected non-empty generated X-Request-Id header")
		}
		var body map[string]string
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || body["status"] != "ok" {
			t.Fatalf("unexpected health body: %q err=%v", rec.Body.String(), err)
		}
	})

	t.Run("request_id_echo_and_sanitization", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/health", nil)
		req.Header.Set("X-Request-Id", "req-abc_123:trace.1")
		rec := httptest.NewRecorder()
		pubMux.ServeHTTP(rec, req)
		if got := rec.Header().Get("X-Request-Id"); got != "req-abc_123:trace.1" {
			t.Fatalf("X-Request-Id = %q, want echoed client ID", got)
		}

		badReq := httptest.NewRequest(http.MethodGet, "/api/v1/health", nil)
		badReq.Header.Set("X-Request-Id", "bad id\r\nX-Injected: 1")
		badRec := httptest.NewRecorder()
		pubMux.ServeHTTP(badRec, badReq)
		gotBad := badRec.Header().Get("X-Request-Id")
		if gotBad == "" || strings.ContainsAny(gotBad, " \r\n") || gotBad == badReq.Header.Get("X-Request-Id") {
			t.Fatalf("expected unsafe X-Request-Id to be replaced, got %q", gotBad)
		}
	})

	t.Run("canary_health_check_invariants_healthy_and_degraded", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/health?check=invariants", nil)
		rec := httptest.NewRecorder()
		pubMux.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("healthy invariants status = %d, want 200 body=%s", rec.Code, rec.Body.String())
		}
		var okBody map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &okBody); err != nil || okBody["invariants"] != "ok" {
			t.Fatalf("unexpected healthy invariants body: %q", rec.Body.String())
		}

		// Inject a structural violation with a secret-looking ghost node ID and ensure
		// 503 is returned without leaking the ghost node ID into the public response body.
		store.mu.Lock()
		store.alerted["secret-internal-node-id"] = AlertedState{OfflineSince: time.Now()}
		store.mu.Unlock()

		reqBad := httptest.NewRequest(http.MethodGet, "/api/v1/health?check=invariants", nil)
		recBad := httptest.NewRecorder()
		pubMux.ServeHTTP(recBad, reqBad)
		if recBad.Code != http.StatusServiceUnavailable {
			t.Fatalf("violated invariants status = %d, want 503 body=%s", recBad.Code, recBad.Body.String())
		}
		if strings.Contains(recBad.Body.String(), "secret-internal-node-id") {
			t.Fatalf("health canary leaked internal node ID: %s", recBad.Body.String())
		}

		// SanitizeLoadedState restores structural invariants cleanly.
		store.SanitizeLoadedState()
		if err := store.VerifyInvariants(); err != nil {
			t.Fatalf("SanitizeLoadedState failed to restore invariants: %v", err)
		}
		reqFixed := httptest.NewRequest(http.MethodGet, "/api/v1/health?check=invariants", nil)
		recFixed := httptest.NewRecorder()
		pubMux.ServeHTTP(recFixed, reqFixed)
		if recFixed.Code != http.StatusOK {
			t.Fatalf("post-sanitize status = %d, want 200 body=%s", recFixed.Code, recFixed.Body.String())
		}
	})
}

func TestRuntimeObservabilitySCAPIPanicRecovery(t *testing.T) {
	var logBuf bytes.Buffer
	origOut := log.Writer()
	log.SetOutput(&logBuf)
	t.Cleanup(func() { log.SetOutput(origOut) })

	handler := scAPI(http.MethodGet, func(_ http.ResponseWriter, _ *http.Request) (any, error) {
		panic("boom-handler")
	})

	req := httptest.NewRequest(http.MethodGet, "/api/v1/test-panic", nil)
	req.Header.Set("X-Request-Id", "panic-trace-42")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)

	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500", rec.Code)
	}
	if got := rec.Header().Get("X-Request-Id"); got != "panic-trace-42" {
		t.Fatalf("X-Request-Id = %q, want panic-trace-42", got)
	}
	var body map[string]string
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || body["error"] != "internal server error" {
		t.Fatalf("unexpected panic JSON response: %q err=%v", rec.Body.String(), err)
	}
	if !strings.Contains(logBuf.String(), "[req=panic-trace-42]") || !strings.Contains(logBuf.String(), "boom-handler") {
		t.Fatalf("expected correlated panic log entry, got %q", logBuf.String())
	}
}

func TestRuntimeObservabilityStrictInvariantsFlagAndSanitize(t *testing.T) {
	t.Setenv("VITALS_STRICT_INVARIANTS", "1")
	store := newTestStore(t)

	if err := store.checkRuntimeInvariants("clean"); err != nil {
		t.Fatalf("clean store violated invariants: %v", err)
	}
	if got := store.invariantViolations.Load(); got != 0 {
		t.Fatalf("invariantViolations = %d, want 0", got)
	}

	now := time.Now()
	store.mu.Lock()
	store.nodes["n1"] = NodeState{
		Stats:     metrics.NodeStats{NodeID: "wrong-id"},
		FirstSeen: now,
		LastSeen:  now.Add(-time.Minute),
	}
	store.profiles["n1"] = &NodeProfile{
		AutoRenew:             false,
		RenewIntervalSec:      3600,
		TrafficResetDay:       99,
		TrafficLimitType:      "invalid-mode",
		AgentUpdateState:      agentUpdateStateUpdating,
		AgentUpdateLeaseUntil: 0,
	}
	store.mu.Unlock()

	if err := store.checkRuntimeInvariants("corrupted"); err == nil {
		t.Fatalf("expected invariant violation on corrupted store")
	}
	if got := store.invariantViolations.Load(); got != 1 {
		t.Fatalf("invariantViolations = %d, want 1", got)
	}
	// persist() must also execute checkRuntimeInvariants on in-memory stores (dataPath == "").
	if store.dataPath != "" {
		t.Fatalf("expected in-memory store with empty dataPath, got %q", store.dataPath)
	}
	if err := store.persist(); err != nil {
		t.Fatalf("in-memory persist() unexpected error: %v", err)
	}
	if got := store.invariantViolations.Load(); got != 2 {
		t.Fatalf("persist() on in-memory store did not run checkRuntimeInvariants: invariantViolations = %d, want 2", got)
	}

	store.SanitizeLoadedState()
	if err := store.VerifyInvariants(); err != nil {
		t.Fatalf("SanitizeLoadedState left invariant violation: %v", err)
	}
}

func TestPublicSettingsShowConsoleButton(t *testing.T) {
	store := newTestStore(t)

	// Default: hidden, and custom admin_path must never be leaked.
	customPath := "/custom-admin"
	if _, err := store.UpdateSettings(SettingsUpdate{AdminPath: &customPath}); err != nil {
		t.Fatalf("UpdateSettings(admin_path): %v", err)
	}
	ps := store.PublicSettings()
	if ps.ShowConsoleButton {
		t.Fatalf("expected ShowConsoleButton default false, got true")
	}
	if ps.ConsolePath != "" {
		t.Fatalf("expected ConsolePath hidden when ShowConsoleButton is false, got %q", ps.ConsolePath)
	}

	// Enable: PublicSettings exposes both ShowConsoleButton and custom ConsolePath,
	// and snapshot cache hash changes immediately.
	enable := true
	view, err := store.UpdateSettings(SettingsUpdate{ShowConsoleButton: &enable})
	if err != nil {
		t.Fatalf("UpdateSettings(show_console_button=true): %v", err)
	}
	if view.ShowConsoleButton == nil || !*view.ShowConsoleButton {
		t.Fatalf("expected SettingsView.ShowConsoleButton=true, got %v", view.ShowConsoleButton)
	}
	ps = store.PublicSettings()
	if !ps.ShowConsoleButton || ps.ConsolePath != "/custom-admin" {
		t.Fatalf("expected ShowConsoleButton=true ConsolePath=/custom-admin, got %+v", ps)
	}

	// Disable again: ConsolePath is hidden once more.
	disable := false
	if _, err := store.UpdateSettings(SettingsUpdate{ShowConsoleButton: &disable}); err != nil {
		t.Fatalf("UpdateSettings(show_console_button=false): %v", err)
	}
	ps = store.PublicSettings()
	if ps.ShowConsoleButton || ps.ConsolePath != "" {
		t.Fatalf("expected ShowConsoleButton=false ConsolePath=\"\", got %+v", ps)
	}
}
