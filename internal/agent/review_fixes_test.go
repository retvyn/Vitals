package agent

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestParseGRPCTargetRejectsQueryFragmentUserinfoKeepsSubpathFallback(t *testing.T) {
	if target, _, err := parseGRPCTarget("https://demo.example.com/vitals"); err != nil || target != "" {
		t.Fatalf("subpath should fallback cleanly to HTTP (empty target, nil err), got target=%q err=%v", target, err)
	}
	for _, bad := range []string{
		"https://user:pass@demo.example.com",
		"https://demo.example.com?foo=1",
		"https://demo.example.com#frag",
	} {
		if _, _, err := parseGRPCTarget(bad); err == nil {
			t.Fatalf("expected parseGRPCTarget(%q) to fail", bad)
		}
	}
}

func TestRunUpdateStepSkipsFailedReportOnGracefulCancel(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	var states []string
	report := func(_ context.Context, _ string, state, _ string, _ string) error {
		states = append(states, state)
		return nil
	}
	err := runUpdateStep(ctx, report, &RemoteUpdateInstruction{ID: "u1", Version: "v2.0.0"}, "v2.0.0", "updating", "restarting", func() error {
		cancel()
		return context.Canceled
	})
	if err == nil {
		t.Fatalf("expected context.Canceled error")
	}
	for _, s := range states {
		if s == "failed" {
			t.Fatalf("expected graceful cancel not to report failed state, got states=%v", states)
		}
	}
}

func TestParsePingOutputRejectsNegativeOrNonFinite(t *testing.T) {
	lat, loss, st, _ := parsePingOutputForOS("linux", "1 packets transmitted, 1 received, 0% packet loss\nrtt min/avg/max/mdev = 1.0/NaN/2.0/0.1 ms\n")
	if lat != nil || st == "ok" || loss < 0 || loss > 100 {
		t.Fatalf("expected NaN latency rejected, got lat=%v loss=%v st=%q", lat, loss, st)
	}
}

func TestRegisterOnceExchangesBootstrapToken(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/api/v1/agent/register" {
			http.Error(w, "not found", http.StatusNotFound)
			return
		}
		if r.URL.Query().Get("node_id") != "win-node-1" {
			http.Error(w, `{"error":"bad node_id"}`, http.StatusBadRequest)
			return
		}
		if r.Header.Get("X-AGENT-TOKEN") != "boot-secret" {
			http.Error(w, `{"error":"invalid token"}`, http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"agent_token":"issued-node-token-999"}`))
	}))
	defer srv.Close()

	tok, err := RegisterOnce(context.Background(), Config{
		ServerURL:  srv.URL,
		NodeID:     "win-node-1",
		AgentToken: "boot-secret",
	})
	if err != nil {
		t.Fatalf("RegisterOnce unexpected error: %v", err)
	}
	if tok != "issued-node-token-999" {
		t.Fatalf("RegisterOnce = %q, want %q", tok, "issued-node-token-999")
	}

	if _, err := RegisterOnce(context.Background(), Config{
		ServerURL:  srv.URL,
		NodeID:     "win-node-1",
		AgentToken: "wrong-token",
	}); err == nil {
		t.Fatalf("expected RegisterOnce to fail with unauthorized bootstrap token")
	}

	if _, err := RegisterOnce(context.Background(), Config{ServerURL: srv.URL, NodeID: "", AgentToken: "boot-secret"}); err == nil {
		t.Fatalf("expected RegisterOnce to reject empty NodeID")
	}
	if _, err := RegisterOnce(context.Background(), Config{ServerURL: srv.URL, NodeID: "win-node-1", AgentToken: ""}); err == nil {
		t.Fatalf("expected RegisterOnce to reject empty AgentToken")
	}
}
