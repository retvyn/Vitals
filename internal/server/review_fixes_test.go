package server

import (
	"context"
	"database/sql"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"vitals/internal/metrics"
	"vitals/internal/updater"
)

func TestAgentUpdateStaleFailedReconciledOnStatsBootAndCheck(t *testing.T) {
	store := newTestStore(t)
	store.buildVersion = "v1.2.0"
	nodeID := "node-upd-reconcile"
	now := time.Now()

	// 1. Persisted stale "failed" state when node stats already report target version -> SanitizeLoadedState reconciles on boot.
	store.mu.Lock()
	store.nodes[nodeID] = NodeState{
		Stats:     metrics.NodeStats{NodeID: nodeID, AgentVersion: "v1.2.0"},
		FirstSeen: now.Add(-time.Minute),
		LastSeen:  now,
	}
	store.profiles[nodeID] = &NodeProfile{
		Alias:                    "Node Upd",
		AgentUpdateState:         agentUpdateStateFailed,
		AgentUpdateTargetVersion: "v1.2.0",
		AgentUpdateMessage:       "download failed earlier",
	}
	store.mu.Unlock()

	store.SanitizeLoadedState()
	if err := store.VerifyInvariants(); err != nil {
		t.Fatalf("VerifyInvariants after SanitizeLoadedState: %v", err)
	}
	if p := store.profiles[nodeID]; p.AgentUpdateState != agentUpdateStateSucceeded || p.AgentUpdateMessage == "download failed earlier" {
		t.Fatalf("expected SanitizeLoadedState to reconcile stale failed state, got state=%q msg=%q", p.AgentUpdateState, p.AgentUpdateMessage)
	}

	// 2. Heartbeat updateNodeStats reconciles terminal "failed" when agent reports >= target version.
	store.mu.Lock()
	store.profiles[nodeID].AgentUpdateState = agentUpdateStateFailed
	store.profiles[nodeID].AgentUpdateTargetVersion = "v1.2.0"
	store.profiles[nodeID].AgentUpdateMessage = "previous failure"
	store.mu.Unlock()

	if _, _, err := store.updateNodeStats(metrics.NodeStats{NodeID: nodeID, Hostname: "h1", AgentVersion: "v1.2.0"}); err != nil {
		t.Fatalf("updateNodeStats: %v", err)
	}
	if err := store.VerifyInvariants(); err != nil {
		t.Fatalf("VerifyInvariants after UpdateNode: %v", err)
	}
	if p := store.profiles[nodeID]; p.AgentUpdateState != agentUpdateStateSucceeded || p.AgentUpdateMessage == "previous failure" {
		t.Fatalf("expected UpdateNode to clear stale failed state, got state=%q msg=%q", p.AgentUpdateState, p.AgentUpdateMessage)
	}

	// 3. clearStaleFailedAgentUpdateIfCurrent reconciles even if stored target was higher/empty when latest == current.
	store.mu.Lock()
	store.profiles[nodeID].AgentUpdateState = agentUpdateStateFailed
	store.profiles[nodeID].AgentUpdateTargetVersion = "v9.9.9"
	store.profiles[nodeID].AgentUpdateMessage = "old err"
	store.mu.Unlock()

	if !store.clearStaleFailedAgentUpdateIfCurrent(nodeID, "v1.2.0", "v1.2.0") {
		t.Fatalf("expected clearStaleFailedAgentUpdateIfCurrent to reconcile stale failed state")
	}
	if err := store.VerifyInvariants(); err != nil {
		t.Fatalf("VerifyInvariants after clearStaleFailedAgentUpdateIfCurrent: %v", err)
	}
	if p := store.profiles[nodeID]; p.AgentUpdateState != agentUpdateStateSucceeded || p.AgentUpdateLeaseUntil != 0 {
		t.Fatalf("unexpected profile state after clearStaleFailedAgentUpdateIfCurrent: %+v", *p)
	}

	// 4. When server upgrades to v1.3.0, stale "succeeded" on v1.2.0 clears to idle so update badge surfaces cleanly.
	store.mu.Lock()
	store.buildVersion = "v1.3.0"
	store.mu.Unlock()
	if _, _, err := store.updateNodeStats(metrics.NodeStats{NodeID: nodeID, Hostname: "h1", AgentVersion: "v1.2.0"}); err != nil {
		t.Fatalf("updateNodeStats: %v", err)
	}
	if p := store.profiles[nodeID]; p.AgentUpdateState != "" || p.AgentUpdateTargetVersion != "" {
		t.Fatalf("expected stale succeeded state cleared on newer server version, got state=%q target=%q", p.AgentUpdateState, p.AgentUpdateTargetVersion)
	}
}

func TestDeliverAgentConfigResetsRestartingToPendingOnLeaseExpiry(t *testing.T) {
	store := newTestStore(t)
	nodeID := "node-restart-retry"
	if _, _, err := store.updateNodeStats(metrics.NodeStats{
		NodeID:            nodeID,
		Hostname:          "h1",
		OS:                "linux",
		Arch:              "amd64",
		AgentVersion:      "v1.0.0",
		AgentRemoteUpdate: true,
	}); err != nil {
		t.Fatalf("updateNodeStats: %v", err)
	}
	_, status, err := store.QueueAgentUpdate(nodeID, AgentUpdateInstruction{
		ID:          "upd-retry-1",
		Version:     "v1.1.0",
		DownloadURL: "https://github.com/retvyn/Vitals/releases/download/v1.1.0/vitals-agent-linux-amd64",
	})
	if err != nil || status != agentUpdateQueueQueued {
		t.Fatalf("QueueAgentUpdate: status=%q err=%v", status, err)
	}
	cfg, leased := store.DeliverAgentConfig(nodeID, true)
	if cfg.Update == nil || !leased {
		t.Fatalf("expected initial update delivery")
	}
	if ok, err := store.applyAgentUpdateReportNodeLocked(nodeID, AgentUpdateReport{ID: "upd-retry-1", Version: "v1.1.0", State: agentUpdateStateUpdating}); !ok || err != nil {
		t.Fatalf("report updating failed: ok=%v err=%v", ok, err)
	}
	if ok, err := store.applyAgentUpdateReportNodeLocked(nodeID, AgentUpdateReport{ID: "upd-retry-1", Version: "v1.1.0", State: agentUpdateStateRestarting}); !ok || err != nil {
		t.Fatalf("report restarting failed: ok=%v err=%v", ok, err)
	}

	// Simulate restarting lease expiry while active instruction remains queued.
	store.mu.Lock()
	store.profiles[nodeID].AgentUpdateLeaseUntil = 1
	store.mu.Unlock()

	cfg2, leased2 := store.DeliverAgentConfig(nodeID, true)
	if cfg2.Update == nil || !leased2 {
		t.Fatalf("expected re-dispatch after lease expiry")
	}
	if p := store.profiles[nodeID]; p.AgentUpdateState != agentUpdateStatePending {
		t.Fatalf("expected state reset to pending on re-dispatch, got %q", p.AgentUpdateState)
	}
	if ok, err := store.applyAgentUpdateReportNodeLocked(nodeID, AgentUpdateReport{ID: "upd-retry-1", Version: "v1.1.0", State: agentUpdateStateUpdating}); !ok || err != nil {
		t.Fatalf("expected pending -> updating to succeed after re-dispatch, got ok=%v err=%v", ok, err)
	}
	if err := store.VerifyInvariants(); err != nil {
		t.Fatalf("VerifyInvariants failed: %v", err)
	}
}

func TestImportConfigAutoRenewInvariantAndEmptySlices(t *testing.T) {
	store := newTestStore(t)
	store.mu.Lock()
	store.settings.NotifyChannels = []NotifyChannel{{
		ID:      "ch-old",
		Type:    notifyChannelTypeFeishu,
		Name:    "Old",
		Enabled: true,
		Secrets: map[string]string{"webhook": "https://open.feishu.cn/open-apis/bot/v2/hook/old"},
	}}
	store.settings.AlertRules = []AlertRule{
		builtinOfflineAlertRule(300),
		{ID: "r-custom", Name: "Custom CPU", Enabled: true, Metric: alertMetricCPU, Op: alertOpGT, Threshold: 90, DurationSec: 60, Ratio: 0.7, Scope: AlertScope{Mode: alertScopeAll}, Repeat: alertRepeatOnce},
	}
	store.mu.Unlock()

	payload := ConfigTransferData{
		Version: configExportVersion,
		Settings: SettingsView{
			SiteTitle:      "Cleaned",
			AdminPath:      "/admin",
			NotifyChannels: []NotifyChannel{},
			AlertRules:     []AlertRule{},
		},
		Profiles: map[string]*ConfigTransferProfile{
			"n-ar": {
				Alias:            "AR",
				AutoRenew:        false,
				RenewIntervalSec: 86400,
			},
		},
	}
	if _, err := store.ImportConfig(payload); err != nil {
		t.Fatalf("ImportConfig failed: %v", err)
	}
	if err := store.VerifyInvariants(); err != nil {
		t.Fatalf("VerifyInvariants failed after ImportConfig: %v", err)
	}
	if p := store.profiles["n-ar"]; p == nil || p.RenewIntervalSec != 0 {
		t.Fatalf("expected RenewIntervalSec=0 when AutoRenew=false, got %+v", p)
	}
	if len(store.settings.NotifyChannels) != 0 {
		t.Fatalf("expected empty NotifyChannels imported to clear old channels, got %d", len(store.settings.NotifyChannels))
	}
	for _, r := range store.settings.AlertRules {
		if r.ID == "r-custom" {
			t.Fatalf("expected old custom AlertRule removed when importing empty alert_rules")
		}
	}
}

func TestNormalizeDomainsAndSQLitePipeRuleStateKey(t *testing.T) {
	got := sfNormalizeDomains([]string{"@Example.COM", "example.com", "  @EXAMPLE.com  ", "@bad domain.com", ""})
	want := []string{"example.com"}
	if !slices.Equal(got, want) {
		t.Fatalf("sfNormalizeDomains = %v, want %v", got, want)
	}

	dbPath := filepath.Join(t.TempDir(), stateDBFileName)
	sdb, err := openSQLiteStateDB(dbPath, true)
	if err != nil {
		t.Fatalf("openSQLiteStateDB: %v", err)
	}
	defer func() { _ = sdb.Close() }()
	if err := ensureSQLiteSchema(context.Background(), sdb); err != nil {
		t.Fatalf("ensureSQLiteSchema: %v", err)
	}

	pipeNodeID := "edge|rack|01"
	ruleID := "rule_cpu"
	key := ruleStateKey(pipeNodeID, ruleID)
	tx, err := sdb.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatalf("BeginTx: %v", err)
	}
	if err := writeSQLiteRuleAlertStatesTx(context.Background(), tx, map[string]RuleAlertState{
		key: {State: ruleStateFiring, FiringSince: time.Now().UTC()},
	}); err != nil {
		_ = tx.Rollback()
		t.Fatalf("writeSQLiteRuleAlertStatesTx: %v", err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatalf("Commit: %v", err)
	}

	var storedNodeID, storedRuleID string
	if err := sdb.QueryRow("SELECT node_id, rule_id FROM rule_alert_states WHERE state_key = ?", key).Scan(&storedNodeID, &storedRuleID); err != nil && err != sql.ErrNoRows {
		t.Fatalf("query rule_alert_states: %v", err)
	}
	if storedNodeID != pipeNodeID || storedRuleID != ruleID {
		t.Fatalf("stored (%q, %q), want (%q, %q)", storedNodeID, storedRuleID, pipeNodeID, ruleID)
	}
}

func TestCollectAlertEventsRespectsNotifyRecoverAndNeverDelivered(t *testing.T) {
	now := time.Now().Truncate(time.Second)

	// Case 1: NotifyRecover == false drops recovery silently (neither recEv nor skipEv).
	s1 := newTestStore(t)
	r1 := builtinOfflineAlertRule(60)
	r1.NotifyRecover = false
	s1.settings.AlertOfflineSec = 60
	s1.settings.AlertRules = []AlertRule{r1}
	s1.profiles["n1"] = &NodeProfile{Alias: "N1", AlertEnabled: new(true)}
	s1.nodes["n1"] = NodeState{Stats: metrics.NodeStats{NodeID: "n1"}, LastSeen: now}
	s1.alerted["n1"] = AlertedState{OfflineSince: now.Add(-2 * time.Minute), Delivered: map[string]bool{"ch1": true}}

	_, _, rec1, skip1 := s1.CollectAlertEvents(now)
	if len(rec1) != 0 || len(skip1) != 0 {
		t.Fatalf("expected NotifyRecover=false to suppress rec and skip, got rec=%d skip=%d", len(rec1), len(skip1))
	}

	// Case 2: NotifyRecover == true with empty Delivered (even RetryCount == 0) routes to skipEv, not recEv.
	s2 := newTestStore(t)
	r2 := builtinOfflineAlertRule(60)
	r2.NotifyRecover = true
	s2.settings.AlertOfflineSec = 60
	s2.settings.AlertRules = []AlertRule{r2}
	s2.profiles["n1"] = &NodeProfile{Alias: "N1", AlertEnabled: new(true)}
	s2.nodes["n1"] = NodeState{Stats: metrics.NodeStats{NodeID: "n1"}, LastSeen: now}
	s2.alerted["n1"] = AlertedState{OfflineSince: now.Add(-2 * time.Minute), RetryCount: 0}

	_, _, rec2, skip2 := s2.CollectAlertEvents(now)
	if len(rec2) != 0 || len(skip2) != 1 {
		t.Fatalf("expected undelivered alert to route to skipEv, got rec=%d skip=%d", len(rec2), len(skip2))
	}
}

func TestAgentUpdateLeaseNoLivelockAndHardTimeout(t *testing.T) {
	store := newTestStore(t)
	nodeID := "node-win-livelock"
	if _, _, err := store.updateNodeStats(metrics.NodeStats{
		NodeID:            nodeID,
		Hostname:          "win-host",
		OS:                "Microsoft Windows Server 2022",
		Arch:              "amd64",
		AgentVersion:      "v0.0.7",
		AgentRemoteUpdate: true,
	}); err != nil {
		t.Fatalf("updateNodeStats: %v", err)
	}
	_, status, err := store.QueueAgentUpdate(nodeID, AgentUpdateInstruction{
		ID:          "upd-win-1",
		Version:     "v0.0.8",
		DownloadURL: "https://github.com/retvyn/Vitals/releases/download/v0.0.8/vitals-agent-windows-amd64.exe",
		ChecksumURL: "https://github.com/retvyn/Vitals/releases/download/v0.0.8/SHA256SUMS",
	})
	if err != nil || status != agentUpdateQueueQueued {
		t.Fatalf("QueueAgentUpdate: status=%q err=%v", status, err)
	}
	if _, leased := store.DeliverAgentConfig(nodeID, true); !leased {
		t.Fatalf("expected initial dispatch")
	}
	if ok, err := store.applyAgentUpdateReportNodeLocked(nodeID, AgentUpdateReport{ID: "upd-win-1", Version: "v0.0.8", State: agentUpdateStateUpdating}); !ok || err != nil {
		t.Fatalf("report updating: ok=%v err=%v", ok, err)
	}
	beforeRestart := time.Now().Unix()
	if ok, err := store.applyAgentUpdateReportNodeLocked(nodeID, AgentUpdateReport{ID: "upd-win-1", Version: "v0.0.8", State: agentUpdateStateRestarting}); !ok || err != nil {
		t.Fatalf("report restarting: ok=%v err=%v", ok, err)
	}

	// 1. Restarting lease must be >= reportGrace (600s) so lease expiry cannot livelock inside the 10m grace window.
	store.mu.RLock()
	leaseDur := store.profiles[nodeID].AgentUpdateLeaseUntil - beforeRestart
	store.mu.RUnlock()
	if leaseDur < agentUpdateReportGraceSec-1 {
		t.Fatalf("restarting lease = %ds, want >= %ds", leaseDur, agentUpdateReportGraceSec)
	}

	// 2. Grace window protects active attempt right at 1h (3600s <= age < 4200s) when report is fresh.
	now := time.Now()
	store.mu.Lock()
	p := store.profiles[nodeID]
	p.AgentUpdate.RequestedAt = now.Unix() - int64(agentUpdateDispatchTimeout/time.Second) - 30
	p.AgentUpdateReportedAt = now.Unix() - 10
	stillProtected := expireStaleAgentUpdateLocked(p, now)
	store.mu.Unlock()
	if stillProtected {
		t.Fatalf("expected active report inside grace window (< hard timeout) not to expire yet")
	}

	// 3. Past hard timeout (4200s), DeliverAgentConfig MUST expire and refuse to re-dispatch even if ReportedAt was refreshed 10s ago.
	store.mu.Lock()
	p = store.profiles[nodeID]
	p.AgentUpdate.RequestedAt = now.Unix() - agentUpdateHardTimeoutSec
	p.AgentUpdateReportedAt = now.Unix() - 10
	p.AgentUpdateLeaseUntil = now.Unix() - 5
	store.mu.Unlock()

	cfg, persistNeeded := store.DeliverAgentConfig(nodeID, true)
	if cfg.Update != nil || !persistNeeded {
		t.Fatalf("expected DeliverAgentConfig to expire hard-timed-out update instead of re-dispatching: hasUpd=%v persist=%v", cfg.Update != nil, persistNeeded)
	}
	store.mu.RLock()
	gotState, gotUpd, gotLease := store.profiles[nodeID].AgentUpdateState, store.profiles[nodeID].AgentUpdate, store.profiles[nodeID].AgentUpdateLeaseUntil
	store.mu.RUnlock()
	if gotState != agentUpdateStateFailed || gotUpd != nil || gotLease != 0 {
		t.Fatalf("unexpected expired profile state: state=%q upd=%v lease=%d", gotState, gotUpd, gotLease)
	}
	// 4. QueueAgentUpdate must expire an already-stale active instruction and accept a fresh queue.
	_, status2, err := store.QueueAgentUpdate(nodeID, AgentUpdateInstruction{
		ID:          "upd-win-2",
		Version:     "v0.0.8",
		DownloadURL: "https://github.com/retvyn/Vitals/releases/download/v0.0.8/vitals-agent-windows-amd64.exe",
		ChecksumURL: "https://github.com/retvyn/Vitals/releases/download/v0.0.8/SHA256SUMS",
	})
	if err != nil || status2 != agentUpdateQueueQueued {
		t.Fatalf("QueueAgentUpdate #2: status=%q err=%v", status2, err)
	}
	store.mu.Lock()
	store.profiles[nodeID].AgentUpdate.RequestedAt = now.Unix() - agentUpdateHardTimeoutSec - 10
	store.profiles[nodeID].AgentUpdateReportedAt = now.Unix() - 10
	store.mu.Unlock()
	qp3, status3, err := store.QueueAgentUpdate(nodeID, AgentUpdateInstruction{
		ID:          "upd-win-3",
		Version:     "v0.0.9",
		DownloadURL: "https://github.com/retvyn/Vitals/releases/download/v0.0.9/vitals-agent-windows-amd64.exe",
		ChecksumURL: "https://github.com/retvyn/Vitals/releases/download/v0.0.9/SHA256SUMS",
	})
	if err != nil || status3 != agentUpdateQueueQueued || qp3.AgentUpdate == nil || qp3.AgentUpdate.ID != "upd-win-3" {
		t.Fatalf("QueueAgentUpdate after stale expiry: status=%q id=%v err=%v", status3, qp3.AgentUpdate, err)
	}

	// 5. DeliverAgentConfig dispatch increments persistDirtyGen, and SanitizeLoadedState backfills zero RequestedAt.
	store.mu.RLock()
	genBefore := store.persistDirtyGen
	store.mu.RUnlock()
	cfg3, leased3 := store.DeliverAgentConfig(nodeID, true)
	store.mu.RLock()
	genAfter := store.persistDirtyGen
	store.mu.RUnlock()
	if cfg3.Update == nil || !leased3 || genAfter <= genBefore {
		t.Fatalf("expected DeliverAgentConfig dispatch to bump persistDirtyGen: upd=%v leased=%v gen=%d->%d", cfg3.Update != nil, leased3, genBefore, genAfter)
	}
	store.mu.Lock()
	store.profiles[nodeID].AgentUpdate.RequestedAt = 0
	store.mu.Unlock()
	store.SanitizeLoadedState()
	store.mu.RLock()
	backfilledReqAt := store.profiles[nodeID].AgentUpdate.RequestedAt
	store.mu.RUnlock()
	if backfilledReqAt <= 0 {
		t.Fatalf("expected SanitizeLoadedState to backfill RequestedAt > 0, got %d", backfilledReqAt)
	}
	if err := store.VerifyInvariants(); err != nil {
		t.Fatalf("VerifyInvariants failed: %v", err)
	}
}

func TestResolveAgentPlatformAndUnsupportedArchGuard(t *testing.T) {
	// 1. Alias normalization for Windows / Linux / non-Linux Unix platforms.
	if goos, goarch := resolveAgentPlatform(metrics.NodeStats{OS: "Microsoft Windows 11 Pro", Arch: "x86_64"}); goos != "windows" || goarch != "amd64" {
		t.Fatalf("windows/x86_64 resolved to (%q, %q)", goos, goarch)
	}
	if goos, goarch := resolveAgentPlatform(metrics.NodeStats{OS: "Microsoft Windows 11", Arch: "aarch64"}); goos != "windows" || goarch != "arm64" {
		t.Fatalf("windows/aarch64 resolved to (%q, %q)", goos, goarch)
	}
	if goos, goarch := resolveAgentPlatform(metrics.NodeStats{OS: "Debian 12", Arch: "armv7l"}); goos != "linux" || goarch != "arm" {
		t.Fatalf("linux/armv7l resolved to (%q, %q)", goos, goarch)
	}
	if goos, goarch := resolveAgentPlatform(metrics.NodeStats{OS: "Microsoft Windows 10", Arch: "i586"}); goos != "windows" || goarch != "386" {
		t.Fatalf("windows/i586 resolved to (%q, %q)", goos, goarch)
	}
	if goos, goarch := resolveAgentPlatform(metrics.NodeStats{OS: "OpenBSD 7.6", Arch: "amd64"}); goos != "openbsd" || goarch != "amd64" {
		t.Fatalf("OpenBSD resolved to (%q, %q), must not be misclassified as linux", goos, goarch)
	}
	if resolveAgentUpdateSupported(metrics.NodeStats{OS: "OpenBSD 7.6", Arch: "amd64", AgentVersion: "v0.0.7", AgentRemoteUpdate: true}) {
		t.Fatalf("expected openbsd/amd64 to be marked unsupported")
	}

	// 2. Unsupported architecture (e.g. windows/386) is flagged unsupported cleanly.
	win386 := metrics.NodeStats{NodeID: "win-386", OS: "Microsoft Windows 10", Arch: "386", AgentVersion: "v0.0.7", AgentRemoteUpdate: true}
	if resolveAgentUpdateSupported(win386) {
		t.Fatalf("expected windows/386 to be marked unsupported")
	}
	if reason := resolveAgentUpdateUnsupportedReason(win386); !strings.Contains(reason, "windows/386") {
		t.Fatalf("unexpected unsupported reason for windows/386: %q", reason)
	}

	// 3. Missing OS or Arch MUST NOT fall back to server's own runtime.GOOS/runtime.GOARCH.
	validRel := updater.ReleaseInfo{
		LatestVersion: "0.0.8",
		DownloadURL:   "https://github.com/retvyn/Vitals/releases/download/v0.0.8/vitals-agent-linux-amd64",
		ChecksumURL:   "https://github.com/retvyn/Vitals/releases/download/v0.0.8/SHA256SUMS",
	}
	for _, tc := range []struct {
		name    string
		stats   metrics.NodeStats
		wantSub string
	}{
		{
			name:    "missing-os",
			stats:   metrics.NodeStats{NodeID: "n-no-os", OS: "", Arch: "amd64", AgentVersion: "v0.0.7", AgentRemoteUpdate: true},
			wantSub: "操作系统",
		},
		{
			name:    "missing-arch",
			stats:   metrics.NodeStats{NodeID: "n-no-arch", OS: "Microsoft Windows 11", Arch: "", AgentVersion: "v0.0.7", AgentRemoteUpdate: true},
			wantSub: "架构",
		},
		{
			name:    "missing-both",
			stats:   metrics.NodeStats{NodeID: "n-no-both", OS: "", Arch: "", AgentVersion: "v0.0.7", AgentRemoteUpdate: true},
			wantSub: "操作系统和架构",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if msg := agentUpdateReleaseAssetError(tc.stats, validRel); !strings.Contains(msg, tc.wantSub) {
				t.Fatalf("agentUpdateReleaseAssetError = %q, want substring %q", msg, tc.wantSub)
			}
			store := newTestStore(t)
			store.mu.Lock()
			store.nodes[tc.stats.NodeID] = NodeState{Stats: tc.stats, LastSeen: time.Now()}
			store.mu.Unlock()

			// GET returns AgentUpdateView with supported=false and informative message without hitting GitHub.
			getReq := httptest.NewRequest(http.MethodGet, "/api/v1/nodes/"+tc.stats.NodeID+"/agent-update", nil)
			res, err := handleAdminNodeAgentUpdate(httptest.NewRecorder(), getReq, store, nil, tc.stats.NodeID)
			if err != nil {
				t.Fatalf("GET handleAdminNodeAgentUpdate err: %v", err)
			}
			view, ok := res.(AgentUpdateView)
			if !ok || view.Supported || !strings.Contains(view.Message, tc.wantSub) {
				t.Fatalf("GET view = %+v, want Supported=false and msg containing %q", res, tc.wantSub)
			}

			// POST returns 400 Bad Request without dispatching a mismatched OS/arch binary.
			postReq := httptest.NewRequest(http.MethodPost, "/api/v1/nodes/"+tc.stats.NodeID+"/agent-update", nil)
			if _, err := handleAdminNodeAgentUpdate(httptest.NewRecorder(), postReq, store, nil, tc.stats.NodeID); err == nil {
				t.Fatalf("expected POST handleAdminNodeAgentUpdate to reject %s", tc.name)
			}
		})
	}
}
