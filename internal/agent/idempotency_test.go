package agent

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"vitals/internal/metrics"
)

type countingRegisterControlPlane struct {
	fakeControlPlane
	registerCalls atomic.Int32
	registerGate  chan struct{}
	issuedToken   string
}

func (c *countingRegisterControlPlane) RegisterNodeToken(_ context.Context, _, _ string) (string, error) {
	c.registerCalls.Add(1)
	if c.registerGate != nil {
		<-c.registerGate
	}
	return c.issuedToken, nil
}

func TestApplyRemoteConfigDuplicateUpdateIDSuppressedAcrossLeaseAndNilPolls(t *testing.T) {
	origCanSelf := canSelfUpdate
	origApply := applyBinaryReleaseAsset
	origRestart := restartSelf
	origNow := remoteUpdateNow
	defer func() {
		canSelfUpdate = origCanSelf
		applyBinaryReleaseAsset = origApply
		restartSelf = origRestart
		remoteUpdateNow = origNow
		_ = remoteUpdateNow()
	}()

	now := time.Unix(1_700_000_000, 0).UTC()
	var clockMu sync.Mutex
	remoteUpdateNow = func() time.Time {
		clockMu.Lock()
		defer clockMu.Unlock()
		return now
	}
	advance := func(d time.Duration) {
		clockMu.Lock()
		now = now.Add(d)
		clockMu.Unlock()
	}

	t.Run("successful binary update never reruns after nil poll and >2m lease expiry", func(t *testing.T) {
		canSelfUpdate = func() bool { return true }
		var applyCalls, restartCalls atomic.Int32
		applyBinaryReleaseAsset = func(context.Context, string, string, string, string) error {
			applyCalls.Add(1)
			return nil
		}
		restartSelf = func() error {
			restartCalls.Add(1)
			return nil
		}

		cp := &fakeControlPlane{}
		cfg := Config{
			ServerURL:    "https://monitor.example.com",
			NodeID:       "dup-node-1",
			AgentVersion: "v1.0.0",
			AgentToken:   "tok-1",
		}
		runner := newAgentRunner(cfg, cp, metrics.NewCollector(cfg.NodeID, cfg.NodeID, "", nil))
		runner.collectDiskDetails = nil

		inst := RemoteUpdateInstruction{
			ID:          "upd-dup-1",
			Version:     "v1.1.0",
			DownloadURL: "https://github.com/retvyn/Vitals/releases/download/v1.1.0/vitals-agent-linux-amd64",
			ChecksumURL: "https://github.com/retvyn/Vitals/releases/download/v1.1.0/SHA256SUMS",
			RequestedAt: 1000,
		}

		// First delivery executes once.
		runner.applyRemoteConfig(context.Background(), RemoteConfig{Update: &inst})
		runner.updateWG.Wait()

		// Intermediate poll with Update=nil (server lease active) must NOT wipe completed UpdateID.
		advance(30 * time.Second)
		runner.applyRemoteConfig(context.Background(), RemoteConfig{Update: nil})

		// Server lease expires (>2m later) and server re-delivers the exact same UpdateID
		// (and even with a refreshed RequestedAt).
		advance(5 * time.Minute)
		redelivered := inst
		redelivered.RequestedAt = 2000
		runner.applyRemoteConfig(context.Background(), RemoteConfig{Update: &inst})
		runner.applyRemoteConfig(context.Background(), RemoteConfig{Update: &redelivered})
		runner.updateWG.Wait()

		if got := applyCalls.Load(); got != 1 {
			t.Fatalf("expected applyBinaryReleaseAsset called once, got %d", got)
		}
		if got := restartCalls.Load(); got != 1 {
			t.Fatalf("expected restartSelf called once, got %d", got)
		}
		cp.mu.Lock()
		reports := append([]fakeUpdateReport(nil), cp.updateReports...)
		cp.mu.Unlock()
		if len(reports) != 2 || reports[0].state != "updating" || reports[1].state != "restarting" {
			t.Fatalf("expected exactly [updating restarting] reports, got %+v", reports)
		}
	})

	t.Run("already-at-target-version succeeded report never repeats after nil poll and >2m", func(t *testing.T) {
		canSelfUpdate = func() bool { return true }
		cp := &fakeControlPlane{}
		cfg := Config{
			ServerURL:    "https://monitor.example.com",
			NodeID:       "dup-node-eq",
			AgentVersion: "v1.1.0",
			AgentToken:   "tok-eq",
		}
		runner := newAgentRunner(cfg, cp, metrics.NewCollector(cfg.NodeID, cfg.NodeID, "", nil))
		runner.collectDiskDetails = nil

		inst := RemoteUpdateInstruction{ID: "upd-eq-1", Version: "v1.1.0"}
		runner.applyRemoteConfig(context.Background(), RemoteConfig{Update: &inst})
		runner.updateWG.Wait()

		advance(30 * time.Second)
		runner.applyRemoteConfig(context.Background(), RemoteConfig{Update: nil})
		advance(10 * time.Minute)
		runner.applyRemoteConfig(context.Background(), RemoteConfig{Update: &inst})
		runner.updateWG.Wait()

		cp.mu.Lock()
		reports := append([]fakeUpdateReport(nil), cp.updateReports...)
		cp.mu.Unlock()
		if len(reports) != 1 || reports[0].state != "succeeded" || reports[0].updateID != "upd-eq-1" {
			t.Fatalf("expected single succeeded report for upd-eq-1, got %+v", reports)
		}
	})
}

func TestApplyRemoteConfigConcurrentDuplicateUpdateIDRunsOnce(t *testing.T) {
	origCanSelf := canSelfUpdate
	origApply := applyBinaryReleaseAsset
	origRestart := restartSelf
	defer func() {
		canSelfUpdate = origCanSelf
		applyBinaryReleaseAsset = origApply
		restartSelf = origRestart
	}()

	canSelfUpdate = func() bool { return true }
	started := make(chan struct{})
	release := make(chan struct{})
	var applyCalls atomic.Int32
	applyBinaryReleaseAsset = func(context.Context, string, string, string, string) error {
		if applyCalls.Add(1) == 1 {
			close(started)
			<-release
		}
		return nil
	}
	restartSelf = func() error { return nil }

	cp := &fakeControlPlane{}
	cfg := Config{
		ServerURL:    "https://monitor.example.com",
		NodeID:       "conc-node-1",
		AgentVersion: "v1.0.0",
	}
	runner := newAgentRunner(cfg, cp, metrics.NewCollector(cfg.NodeID, cfg.NodeID, "", nil))
	runner.collectDiskDetails = nil

	inst := RemoteUpdateInstruction{ID: "upd-conc-1", Version: "v1.2.0"}
	runner.applyRemoteConfig(context.Background(), RemoteConfig{Update: &inst})
	<-started

	// Overlapping duplicate polls while first update is still downloading.
	runner.applyRemoteConfig(context.Background(), RemoteConfig{Update: &inst})
	runner.applyRemoteConfig(context.Background(), RemoteConfig{Update: &inst})

	close(release)
	runner.updateWG.Wait()

	if got := applyCalls.Load(); got != 1 {
		t.Fatalf("expected single concurrent execution, got %d", got)
	}
}

func TestApplyRemoteConfigTransientFailureBacksOffAndSurvivesNilPoll(t *testing.T) {
	origCanSelf := canSelfUpdate
	origApply := applyBinaryReleaseAsset
	origRestart := restartSelf
	origNow := remoteUpdateNow
	defer func() {
		canSelfUpdate = origCanSelf
		applyBinaryReleaseAsset = origApply
		restartSelf = origRestart
		remoteUpdateNow = origNow
	}()

	now := time.Unix(1_700_000_000, 0).UTC()
	var clockMu sync.Mutex
	remoteUpdateNow = func() time.Time {
		clockMu.Lock()
		defer clockMu.Unlock()
		return now
	}
	advance := func(d time.Duration) {
		clockMu.Lock()
		now = now.Add(d)
		clockMu.Unlock()
	}

	canSelfUpdate = func() bool { return true }
	var applyCalls atomic.Int32
	applyBinaryReleaseAsset = func(context.Context, string, string, string, string) error {
		if applyCalls.Add(1) == 1 {
			return errors.New("temporary download timeout")
		}
		return nil
	}
	restartSelf = func() error { return nil }

	cp := &fakeControlPlane{}
	cfg := Config{
		ServerURL:    "https://monitor.example.com",
		NodeID:       "retry-node-1",
		AgentVersion: "v1.0.0",
	}
	runner := newAgentRunner(cfg, cp, metrics.NewCollector(cfg.NodeID, cfg.NodeID, "", nil))
	runner.collectDiskDetails = nil

	inst := RemoteUpdateInstruction{ID: "upd-transient-1", Version: "v1.2.0"}

	// Attempt 1 fails transiently.
	runner.applyRemoteConfig(context.Background(), RemoteConfig{Update: &inst})
	runner.updateWG.Wait()
	if got := applyCalls.Load(); got != 1 {
		t.Fatalf("expected 1st attempt executed, got %d", got)
	}

	// Intermediate nil poll + redelivery before backoff expires must stay suppressed.
	advance(30 * time.Second)
	runner.applyRemoteConfig(context.Background(), RemoteConfig{Update: nil})
	advance(30 * time.Second)
	runner.applyRemoteConfig(context.Background(), RemoteConfig{Update: &inst})
	runner.updateWG.Wait()
	if got := applyCalls.Load(); got != 1 {
		t.Fatalf("expected redelivery within backoff suppressed, got %d calls", got)
	}

	// Once backoff expires (>=2m), retry runs once and succeeds.
	advance(2 * time.Minute)
	runner.applyRemoteConfig(context.Background(), RemoteConfig{Update: &inst})
	runner.updateWG.Wait()
	if got := applyCalls.Load(); got != 2 {
		t.Fatalf("expected 1 retry after backoff expiry, got %d calls", got)
	}

	// After succeeding, further redeliveries even +10m later are permanently suppressed.
	advance(10 * time.Minute)
	runner.applyRemoteConfig(context.Background(), RemoteConfig{Update: nil})
	runner.applyRemoteConfig(context.Background(), RemoteConfig{Update: &inst})
	runner.updateWG.Wait()
	if got := applyCalls.Load(); got != 2 {
		t.Fatalf("expected no re-execution after completion, got %d calls", got)
	}
}

func TestApplyRemoteConfigPermanentRejectionNotRetriedForSameID(t *testing.T) {
	origCanSelf := canSelfUpdate
	origNow := remoteUpdateNow
	defer func() {
		canSelfUpdate = origCanSelf
		remoteUpdateNow = origNow
	}()

	now := time.Unix(1_700_000_000, 0).UTC()
	var clockMu sync.Mutex
	remoteUpdateNow = func() time.Time {
		clockMu.Lock()
		defer clockMu.Unlock()
		return now
	}
	advance := func(d time.Duration) {
		clockMu.Lock()
		now = now.Add(d)
		clockMu.Unlock()
	}

	canSelfUpdate = func() bool { return true }
	cp := &fakeControlPlane{}
	cfg := Config{
		ServerURL:     "https://monitor.example.com",
		NodeID:        "perm-node-1",
		AgentVersion:  "v2.0.0",
		DisableUpdate: true,
	}
	runner := newAgentRunner(cfg, cp, metrics.NewCollector(cfg.NodeID, cfg.NodeID, "", nil))
	runner.collectDiskDetails = nil

	inst1 := RemoteUpdateInstruction{ID: "upd-perm-1", Version: "v2.1.0"}
	runner.applyRemoteConfig(context.Background(), RemoteConfig{Update: &inst1})
	runner.updateWG.Wait()

	// Nil poll + >5m redelivery of same UpdateID must NOT re-report failed.
	advance(30 * time.Second)
	runner.applyRemoteConfig(context.Background(), RemoteConfig{Update: nil})
	advance(10 * time.Minute)
	runner.applyRemoteConfig(context.Background(), RemoteConfig{Update: &inst1})
	runner.updateWG.Wait()

	// A distinct new UpdateID DOES get evaluated and reports failed once.
	inst2 := RemoteUpdateInstruction{ID: "upd-perm-2", Version: "v1.9.0"}
	runner.applyRemoteConfig(context.Background(), RemoteConfig{Update: &inst2})
	runner.updateWG.Wait()

	cp.mu.Lock()
	reports := append([]fakeUpdateReport(nil), cp.updateReports...)
	cp.mu.Unlock()
	if len(reports) != 2 || reports[0].updateID != "upd-perm-1" || reports[0].state != "failed" ||
		reports[1].updateID != "upd-perm-2" || reports[1].state != "failed" {
		t.Fatalf("expected exactly 1 failed report per distinct UpdateID, got %+v", reports)
	}
}

func TestRegisterAgentTokenSingleFlightSerializesConcurrent401s(t *testing.T) {
	gate := make(chan struct{})
	cp := &countingRegisterControlPlane{
		registerGate: gate,
		issuedToken:  "fresh-dedicated-token",
	}
	cfg := Config{
		ServerURL:  "https://monitor.example.com",
		NodeID:     "sf-node-1",
		AgentToken: "bootstrap-tok",
	}
	runner := newAgentRunner(cfg, cp, metrics.NewCollector(cfg.NodeID, cfg.NodeID, "", nil))
	runner.collectDiskDetails = nil

	var wg sync.WaitGroup
	var ok1, ok2 bool
	wg.Go(func() { ok1 = runner.registerAgentToken(context.Background(), "goroutine-1") })
	// Wait until goroutine 1 enters RegisterNodeToken before starting goroutine 2.
	for cp.registerCalls.Load() == 0 {
		time.Sleep(2 * time.Millisecond)
	}
	wg.Go(func() { ok2 = runner.registerAgentToken(context.Background(), "goroutine-2") })
	time.Sleep(15 * time.Millisecond)
	close(gate)
	wg.Wait()

	if !ok1 || !ok2 {
		t.Fatalf("expected both callers to succeed via single-flight refresh, got ok1=%v ok2=%v", ok1, ok2)
	}
	if got := cp.registerCalls.Load(); got != 1 {
		t.Fatalf("expected single RegisterNodeToken RPC, got %d", got)
	}
	if got := runner.currentAgentToken(); got != "fresh-dedicated-token" {
		t.Fatalf("expected updated agent token, got %q", got)
	}
}

func TestUpdateHistoryBoundedEviction(t *testing.T) {
	origCanSelf := canSelfUpdate
	origNow := remoteUpdateNow
	defer func() {
		canSelfUpdate = origCanSelf
		remoteUpdateNow = origNow
	}()

	now := time.Unix(1_700_000_000, 0).UTC()
	var clockMu sync.Mutex
	remoteUpdateNow = func() time.Time {
		clockMu.Lock()
		defer clockMu.Unlock()
		now = now.Add(time.Second)
		return now
	}
	canSelfUpdate = func() bool { return true }

	cp := &fakeControlPlane{}
	cfg := Config{
		ServerURL:    "https://monitor.example.com",
		NodeID:       "bound-node-1",
		AgentVersion: "v1.0.0",
	}
	runner := newAgentRunner(cfg, cp, metrics.NewCollector(cfg.NodeID, cfg.NodeID, "", nil))
	runner.collectDiskDetails = nil

	for i := range maxUpdateHistoryEntries + 16 {
		inst := RemoteUpdateInstruction{
			ID:      fmt.Sprintf("upd-bound-%03d", i),
			Version: "v1.0.0",
		}
		runner.applyRemoteConfig(context.Background(), RemoteConfig{Update: &inst})
		runner.updateWG.Wait()
	}

	runner.updMu.Lock()
	size := len(runner.updHistory)
	runner.updMu.Unlock()
	if size > maxUpdateHistoryEntries {
		t.Fatalf("expected updHistory bounded to <=%d entries, got %d", maxUpdateHistoryEntries, size)
	}
}

func TestUpdateHistoryEvictionSameTimestampNeverEvictsNewest(t *testing.T) {
	origCanSelf := canSelfUpdate
	origNow := remoteUpdateNow
	defer func() {
		canSelfUpdate = origCanSelf
		remoteUpdateNow = origNow
	}()

	// Frozen clock forces timestamp ties across all inserts (mirrors coarse OS timers / bursts).
	frozen := time.Unix(1_700_000_000, 0).UTC()
	remoteUpdateNow = func() time.Time { return frozen }
	canSelfUpdate = func() bool { return true }

	cp := &fakeControlPlane{}
	cfg := Config{
		ServerURL:    "https://monitor.example.com",
		NodeID:       "tie-node-1",
		AgentVersion: "v1.0.0",
	}
	runner := newAgentRunner(cfg, cp, metrics.NewCollector(cfg.NodeID, cfg.NodeID, "", nil))
	runner.collectDiskDetails = nil

	total := maxUpdateHistoryEntries + 32
	for i := range total {
		inst := RemoteUpdateInstruction{
			ID:      fmt.Sprintf("upd-tie-%03d", i),
			Version: "v1.0.0",
		}
		runner.applyRemoteConfig(context.Background(), RemoteConfig{Update: &inst})
		runner.updateWG.Wait()
	}

	// Re-delivering the just-completed UpdateID immediately must NEVER re-execute.
	newest := RemoteUpdateInstruction{ID: fmt.Sprintf("upd-tie-%03d", total-1), Version: "v1.0.0"}
	runner.applyRemoteConfig(context.Background(), RemoteConfig{Update: &newest})
	runner.updateWG.Wait()

	cp.mu.Lock()
	reportCount := len(cp.updateReports)
	cp.mu.Unlock()
	if reportCount != total {
		t.Fatalf("expected %d total update reports (newest must not be self-evicted on tie), got %d", total, reportCount)
	}

	runner.updMu.Lock()
	defer runner.updMu.Unlock()
	if len(runner.updHistory) != maxUpdateHistoryEntries {
		t.Fatalf("expected exactly %d retained history entries, got %d", maxUpdateHistoryEntries, len(runner.updHistory))
	}
	for i := 0; i < total-maxUpdateHistoryEntries; i++ {
		evictedKey := remoteUpdateKey(RemoteUpdateInstruction{ID: fmt.Sprintf("upd-tie-%03d", i), Version: "v1.0.0"})
		if _, ok := runner.updHistory[evictedKey]; ok {
			t.Fatalf("expected oldest entry %q to be evicted deterministically by seq", evictedKey)
		}
	}
	for i := total - maxUpdateHistoryEntries; i < total; i++ {
		keptKey := remoteUpdateKey(RemoteUpdateInstruction{ID: fmt.Sprintf("upd-tie-%03d", i), Version: "v1.0.0"})
		if _, ok := runner.updHistory[keptKey]; !ok {
			t.Fatalf("expected recent entry %q to be retained", keptKey)
		}
	}
}
