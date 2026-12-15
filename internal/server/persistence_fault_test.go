package server

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"vitals/internal/metrics"

	"github.com/gorilla/websocket"
)

func openTestSQLiteFaultStore(t *testing.T, dbPath string, initBootstrapToken string) *Store {
	t.Helper()
	persisted, loaded, err := loadPersistedData(dbPath)
	if err != nil {
		t.Fatalf("loadPersistedData(%s): %v", dbPath, err)
	}
	settings := Settings{
		AdminPath:           "/admin",
		AdminUser:           "admin",
		AdminPass:           "hash",
		TokenSalt:           "salt",
		AgentToken:          initBootstrapToken,
		SiteTitle:           "Initial Site",
		HomeTitle:           "Initial Home",
		Locale:              defaultLocale,
		AlertOfflineSec:     60,
		ResourceHistoryDays: 7,
		Groups:              []string{"prod"},
		GroupTree:           []GroupNode{{Name: "prod"}},
	}
	if loaded {
		settings, err = mergeSettings(persisted.Settings, settings)
		if err != nil {
			t.Fatalf("mergeSettings: %v", err)
		}
	}
	persisted = applyPersistedDataDefaults(persisted)
	persisted.Settings = settings
	if err := ensureServerIDsForProfiles(persisted.Profiles, persisted.Nodes); err != nil {
		t.Fatalf("ensureServerIDsForProfiles: %v", err)
	}
	if !loaded {
		if err := savePersistedData(dbPath, persisted); err != nil {
			t.Fatalf("seed savePersistedData: %v", err)
		}
	}
	sdb, err := openSQLiteStateDB(dbPath, true)
	if err != nil {
		t.Fatalf("openSQLiteStateDB: %v", err)
	}
	st := &Store{
		nodes:             persisted.Nodes,
		profiles:          persisted.Profiles,
		settings:          settings,
		buildVersion:      "v1.0.0",
		dataPath:          dbPath,
		stateDB:           sdb,
		persistInterval:   time.Second,
		startedAt:         time.Now().Add(-10 * time.Minute),
		alerted:           persisted.Alerted,
		offlineSessions:   persisted.OfflineSessions,
		alertStates:       persisted.AlertStates,
		ruleSamples:       map[ruleSampleKey][]ruleSample{},
		loginAttempts:     map[string]*loginAttempt{},
		configRefresh:     map[string]struct{}{},
		agentIngestRate:   map[string]agentRateWindow{},
		agentRegisterRate: map[string]agentRateWindow{},
	}
	st.SanitizeLoadedState()
	if err := st.VerifyInvariants(); err != nil {
		_ = st.Close()
		t.Fatalf("VerifyInvariants after open: %v", err)
	}
	return st
}

// setTestSQLiteReadOnly deterministically toggles SQLite write failures on the
// store's live connection without OS permission flakes or busy_timeout delays.
func setTestSQLiteReadOnly(t *testing.T, store *Store, readOnly bool) {
	t.Helper()
	store.persistMu.Lock()
	defer store.persistMu.Unlock()
	if store.stateDB == nil {
		t.Fatalf("store.stateDB is nil")
	}
	stmt := "PRAGMA query_only = OFF"
	if readOnly {
		stmt = "PRAGMA query_only = ON"
	}
	if _, err := store.stateDB.ExecContext(context.Background(), stmt); err != nil {
		t.Fatalf("%s failed: %v", stmt, err)
	}
}

func assertFaultStoreInvariants(t *testing.T, store *Store, stage string) {
	t.Helper()
	if err := store.VerifyInvariants(); err != nil {
		t.Fatalf("VerifyInvariants failed at %s: %v", stage, err)
	}
}

func TestSQLitePersistenceFaultRecoverySettingsProfileAndTickFlush(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), stateDBFileName)
	store := openTestSQLiteFaultStore(t, dbPath, "boot-tok-settings")
	hub := &Hub{clients: map[*websocket.Conn]*hubClient{}}
	api := newAgentAPI(store, hub)

	nodeID, agentTok, apiErr := api.registerNormalized("node-fault-1", "boot-tok-settings")
	if apiErr != nil {
		t.Fatalf("initial register failed: %v", apiErr)
	}
	if _, apiErr = api.ingest(metrics.NodeStats{
		NodeID:   nodeID,
		NodeName: "edge-1",
		Hostname: "edge-1.local",
		OS:       "linux",
		Arch:     "amd64",
		CPU:      metrics.CPUInfo{UsagePercent: 25},
	}, agentTok); apiErr != nil {
		t.Fatalf("initial ingest failed: %v", apiErr)
	}
	if err := store.persist(); err != nil {
		t.Fatalf("initial persist failed: %v", err)
	}
	assertFaultStoreInvariants(t, store, "initial-clean")

	// Inject real SQLite transient write failure.
	setTestSQLiteReadOnly(t, store, true)

	_, err := store.UpdateSettings(SettingsUpdate{
		SiteTitle: new("Recovered Site"),
		HomeTitle: new("Recovered Home"),
	})
	if !errors.Is(err, errPersistFailed) {
		t.Fatalf("expected errPersistFailed on UpdateSettings while readonly, got: %v", err)
	}
	_, ok, err := store.UpdateProfile(nodeID, NodeProfileUpdate{
		Alias:  new("Fault-Tolerant Edge"),
		Region: new("SG"),
		Groups: new([]string{"prod"}),
	})
	if !ok || !errors.Is(err, errPersistFailed) {
		t.Fatalf("expected ok=true and errPersistFailed on UpdateProfile while readonly, got ok=%v err=%v", ok, err)
	}
	if !store.HasPendingPersist() {
		t.Fatalf("expected store.HasPendingPersist() == true after transient SQLite fault")
	}
	assertFaultStoreInvariants(t, store, "during-fault")

	// Verify SQLite transaction rollback left prior committed on-disk state intact.
	onDiskBeforeRecovery, loaded, err := loadPersistedData(dbPath)
	if err != nil || !loaded {
		t.Fatalf("loadPersistedData during fault: loaded=%v err=%v", loaded, err)
	}
	if onDiskBeforeRecovery.Settings.SiteTitle != "Initial Site" {
		t.Fatalf("expected rolled-back on-disk SiteTitle=%q, got %q", "Initial Site", onDiskBeforeRecovery.Settings.SiteTitle)
	}

	// Restore SQLite writability and prove tickRunner automatically flushes pending state without new writes.
	setTestSQLiteReadOnly(t, store, false)
	runner := &tickRunner{}
	runner.runOnce(store, hub, time.Now().Add(2*time.Second))

	if store.HasPendingPersist() {
		t.Fatalf("expected tickRunner.runOnce to clear HasPendingPersist() after SQLite recovery")
	}
	assertFaultStoreInvariants(t, store, "after-tick-recovery")

	if err := store.Close(); err != nil {
		t.Fatalf("store.Close failed: %v", err)
	}

	// Reload from disk into a fresh Store and assert all mutations survived durably.
	reloaded := openTestSQLiteFaultStore(t, dbPath, "boot-tok-settings")
	defer func() { _ = reloaded.Close() }()

	if reloaded.settings.SiteTitle != "Recovered Site" || reloaded.settings.HomeTitle != "Recovered Home" {
		t.Fatalf("reloaded settings lost mutations: site=%q home=%q", reloaded.settings.SiteTitle, reloaded.settings.HomeTitle)
	}
	prof := reloaded.profiles[nodeID]
	if prof == nil || prof.Alias != "Fault-Tolerant Edge" || prof.Region != "SG" || prof.AgentAuthToken != agentTok {
		t.Fatalf("reloaded profile mismatch: %+v", prof)
	}
	if _, exists := reloaded.nodes[nodeID]; !exists {
		t.Fatalf("reloaded node %s missing", nodeID)
	}
	assertFaultStoreInvariants(t, reloaded, "reloaded-from-disk")
}

func TestSQLitePersistenceFaultRecoveryAgentRegistrationToken(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), stateDBFileName)
	store := openTestSQLiteFaultStore(t, dbPath, "boot-tok-reg")
	hub := &Hub{clients: map[*websocket.Conn]*hubClient{}}
	api := newAgentAPI(store, hub)

	// Fail SQLite writes during initial registration.
	setTestSQLiteReadOnly(t, store, true)

	_, _, apiErr := api.registerNormalized("node-fault-reg", "boot-tok-reg")
	if apiErr == nil || apiErr.statusCode != 503 {
		t.Fatalf("expected 503 on register during SQLite fault, got: %+v", apiErr)
	}
	if !store.HasPendingPersist() {
		t.Fatalf("expected HasPendingPersist() == true after failed registration persist")
	}
	assertFaultStoreInvariants(t, store, "register-fault-1")

	store.mu.RLock()
	stagedToken := store.profiles["node-fault-reg"].AgentAuthToken
	store.mu.RUnlock()
	if stagedToken == "" {
		t.Fatalf("expected staged agent token to be generated in memory")
	}

	// Second attempt while SQLite is still failing must NOT leak the unpersisted token.
	_, _, apiErr = api.registerNormalized("node-fault-reg", "boot-tok-reg")
	if apiErr == nil || apiErr.statusCode != 503 {
		t.Fatalf("expected 503 on retry while SQLite still readonly, got: %+v", apiErr)
	}
	assertFaultStoreInvariants(t, store, "register-fault-2")

	// Restore SQLite and retry registration: must persist & return the exact same token.
	setTestSQLiteReadOnly(t, store, false)
	regID, regToken, apiErr := api.registerNormalized("node-fault-reg", "boot-tok-reg")
	if apiErr != nil {
		t.Fatalf("expected retry registration to succeed after SQLite recovery, got: %+v", apiErr)
	}
	if regID != "node-fault-reg" || regToken != stagedToken {
		t.Fatalf("expected exact staged token %q for %q, got id=%q tok=%q", stagedToken, "node-fault-reg", regID, regToken)
	}
	if store.HasPendingPersist() {
		t.Fatalf("expected HasPendingPersist() == false after successful registration retry")
	}
	assertFaultStoreInvariants(t, store, "register-recovered")

	if err := store.Close(); err != nil {
		t.Fatalf("store.Close: %v", err)
	}

	reloaded := openTestSQLiteFaultStore(t, dbPath, "boot-tok-reg")
	defer func() { _ = reloaded.Close() }()
	reloadedAPI := newAgentAPI(reloaded, hub)
	if _, apiErr = reloadedAPI.ingest(metrics.NodeStats{
		NodeID: "node-fault-reg",
		OS:     "linux",
		Arch:   "amd64",
	}, regToken); apiErr != nil {
		t.Fatalf("reloaded store rejected persisted agent token: %+v", apiErr)
	}
	assertFaultStoreInvariants(t, reloaded, "register-reloaded")
}

func TestSQLitePersistenceFaultRecoveryAlertTransitions(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), stateDBFileName)
	store := openTestSQLiteFaultStore(t, dbPath, "boot-tok-alerts")
	hub := &Hub{clients: map[*websocket.Conn]*hubClient{}}

	const (
		chID      = "ch-fault-1"
		cpuRuleID = "rule-cpu-fault"
		offNodeID = "node-offline-fault"
		cpuNodeID = "node-cpu-fault"
	)
	now := time.Now().UTC().Truncate(time.Second)

	store.mu.Lock()
	store.settings.AlertOfflineSec = 30
	store.settings.NotifyChannels = []NotifyChannel{
		{
			ID:      chID,
			Type:    notifyChannelTypeFeishu,
			Name:    "Ops Feishu",
			Enabled: true,
			Secrets: map[string]string{"webhook_url": "https://open.feishu.cn/open-apis/bot/v2/hook/fault-test"},
		},
	}
	store.settings.AlertRules = []AlertRule{
		{
			ID:            "rule-offline-fault",
			Name:          "Offline",
			Enabled:       true,
			Metric:        alertMetricOffline,
			Scope:         AlertScope{Mode: alertScopeAll},
			ChannelIDs:    []string{chID},
			NotifyRecover: true,
		},
		{
			ID:            cpuRuleID,
			Name:          "High CPU",
			Enabled:       true,
			Metric:        alertMetricCPU,
			Op:            alertOpGT,
			Threshold:     80,
			DurationSec:   0,
			Ratio:         0.7,
			Scope:         AlertScope{Mode: alertScopeAll},
			ChannelIDs:    []string{chID},
			NotifyRecover: true,
			Repeat:        alertRepeatOnce,
		},
	}
	store.nodes[offNodeID] = NodeState{
		Stats:     metrics.NodeStats{NodeID: offNodeID, NodeName: "Off-1", OS: "linux", Arch: "amd64"},
		FirstSeen: now.Add(-10 * time.Minute),
		LastSeen:  now.Add(-2 * time.Minute),
	}
	store.profiles[offNodeID] = &NodeProfile{ServerID: "srv-off-1", Alias: "Off-1", AlertEnabled: new(true)}
	store.nodes[cpuNodeID] = NodeState{
		Stats:     metrics.NodeStats{NodeID: cpuNodeID, NodeName: "CPU-1", OS: "linux", Arch: "amd64", CPU: metrics.CPUInfo{UsagePercent: 96}},
		FirstSeen: now.Add(-10 * time.Minute),
		LastSeen:  now,
	}
	store.profiles[cpuNodeID] = &NodeProfile{ServerID: "srv-cpu-1", Alias: "CPU-1", AlertEnabled: new(true)}
	store.mu.Unlock()
	if err := store.persist(); err != nil {
		t.Fatalf("seed persist failed: %v", err)
	}
	assertFaultStoreInvariants(t, store, "alerts-seed")

	// Inject transient SQLite fault before alert evaluation and delivery recording.
	setTestSQLiteReadOnly(t, store, true)

	_, offEv, _, _ := store.CollectAlertEvents(now)
	if len(offEv) != 1 || offEv[0].NodeID != offNodeID {
		t.Fatalf("expected 1 offline alert event for %s, got %+v", offNodeID, offEv)
	}
	store.RecordAlertDelivery(offEv, map[string]bool{chID: true}, true)

	batches := store.CollectRuleEvents(now, RuleEvalCadence{ExpiryScan: true, TrafficScan: true})
	if len(batches) != 1 || len(batches[0].Events) != 1 || batches[0].Events[0].NodeID != cpuNodeID {
		t.Fatalf("expected 1 CPU firing batch for %s, got %+v", cpuNodeID, batches)
	}
	firedEventID := batches[0].Events[0].EventID
	store.RecordRuleDelivery(batches[0], map[string]bool{chID: true})

	if !store.HasPendingPersist() {
		t.Fatalf("expected HasPendingPersist() == true after alert transitions under readonly SQLite")
	}
	assertFaultStoreInvariants(t, store, "alerts-during-fault")

	// Restore SQLite and flush via tickRunner.
	setTestSQLiteReadOnly(t, store, false)
	runner := &tickRunner{}
	runner.runOnce(store, hub, now.Add(2*time.Second))
	if store.HasPendingPersist() {
		t.Fatalf("expected HasPendingPersist() == false after tickRunner recovery flush")
	}
	assertFaultStoreInvariants(t, store, "alerts-recovered")

	store.alertDeliveryWG.Wait()
	if err := store.Close(); err != nil {
		t.Fatalf("store.Close: %v", err)
	}

	// Reload from disk and verify exact alert states survived without duplicate re-firing.
	reloaded := openTestSQLiteFaultStore(t, dbPath, "boot-tok-alerts")
	defer func() { _ = reloaded.Close() }()

	offState, ok := reloaded.alerted[offNodeID]
	if !ok || !offState.Delivered[chID] || offState.RetryCount != 0 || offState.RecoveryPending {
		t.Fatalf("reloaded offline alert state mismatch: ok=%v state=%+v", ok, offState)
	}
	ruleState, ok := reloaded.alertStates[ruleStateKey(cpuNodeID, cpuRuleID)]
	if !ok || ruleState.State != ruleStateFiring || !ruleState.FiringDelivered || !ruleState.Delivered[chID] || ruleState.EventID != firedEventID {
		t.Fatalf("reloaded rule alert state mismatch: ok=%v state=%+v wantEventID=%q", ok, ruleState, firedEventID)
	}

	_, dupOff, _, _ := reloaded.CollectAlertEvents(now.Add(5 * time.Second))
	if len(dupOff) != 0 {
		t.Fatalf("expected zero duplicate offline events after reload, got %+v", dupOff)
	}
	dupBatches := reloaded.CollectRuleEvents(now.Add(5*time.Second), RuleEvalCadence{ExpiryScan: true, TrafficScan: true})
	if len(dupBatches) != 0 {
		t.Fatalf("expected zero duplicate rule firing events after reload, got %+v", dupBatches)
	}
	assertFaultStoreInvariants(t, reloaded, "alerts-reloaded")
}

func TestSQLitePersistenceFaultRecoveryAgentUpdateReportAndDedup(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), stateDBFileName)
	store := openTestSQLiteFaultStore(t, dbPath, "boot-tok-upd")
	hub := &Hub{clients: map[*websocket.Conn]*hubClient{}}
	api := newAgentAPI(store, hub)

	nodeID, agentTok, apiErr := api.registerNormalized("node-upd-fault", "boot-tok-upd")
	if apiErr != nil {
		t.Fatalf("register failed: %v", apiErr)
	}
	if _, apiErr = api.ingest(metrics.NodeStats{
		NodeID:       nodeID,
		OS:           "linux",
		Arch:         "amd64",
		AgentVersion: "v1.0.0",
	}, agentTok); apiErr != nil {
		t.Fatalf("ingest failed: %v", apiErr)
	}
	_, status, err := store.QueueAgentUpdate(nodeID, AgentUpdateInstruction{
		ID:          "upd-fault-1",
		Version:     "v2.0.0",
		DownloadURL: "https://github.com/retvyn/Vitals/releases/download/v2.0.0/vitals-agent-linux-amd64",
		ChecksumURL: "https://github.com/retvyn/Vitals/releases/download/v2.0.0/SHA256SUMS",
	})
	if err != nil || status != agentUpdateQueueQueued {
		t.Fatalf("QueueAgentUpdate failed: status=%q err=%v", status, err)
	}
	assertFaultStoreInvariants(t, store, "upd-queued")

	// Phase 1: Fault during non-terminal "updating" report must roll back profile and avoid poisoning dedup.
	setTestSQLiteReadOnly(t, store, true)
	updRep := AgentUpdateReport{
		State:   agentUpdateStateUpdating,
		ID:      "upd-fault-1",
		Version: "v2.0.0",
		Message: "downloading binary",
	}
	if apiErr = api.reportUpdate(nodeID, agentTok, updRep); apiErr == nil || apiErr.statusCode != 503 {
		t.Fatalf("expected 503 on updating report during SQLite fault, got: %+v", apiErr)
	}
	store.mu.RLock()
	p := store.profiles[nodeID]
	if p.AgentUpdate == nil || p.AgentUpdateState != agentUpdateStatePending {
		store.mu.RUnlock()
		t.Fatalf("expected rollback to pending with active instruction, got state=%q upd=%+v", p.AgentUpdateState, p.AgentUpdate)
	}
	_, poisoned := store.agentUpdateDedup[agentUpdateDedupKey{NodeID: nodeID, UpdateID: "upd-fault-1"}]
	store.mu.RUnlock()
	if poisoned {
		t.Fatalf("failed updating report must not poison agentUpdateDedup")
	}
	assertFaultStoreInvariants(t, store, "upd-phase1-rollback")

	// Recover SQLite and retry "updating" report.
	setTestSQLiteReadOnly(t, store, false)
	if apiErr = api.reportUpdate(nodeID, agentTok, updRep); apiErr != nil {
		t.Fatalf("retry updating report failed after recovery: %+v", apiErr)
	}
	store.mu.RLock()
	if store.profiles[nodeID].AgentUpdateState != agentUpdateStateUpdating {
		store.mu.RUnlock()
		t.Fatalf("expected state=updating after retry, got %q", store.profiles[nodeID].AgentUpdateState)
	}
	store.mu.RUnlock()
	assertFaultStoreInvariants(t, store, "upd-phase1-recovered")

	// Phase 2: Fault during terminal "succeeded" report must preserve AgentUpdate and avoid poisoning dedup.
	setTestSQLiteReadOnly(t, store, true)
	doneRep := AgentUpdateReport{
		State:   agentUpdateStateSucceeded,
		ID:      "upd-fault-1",
		Version: "v2.0.0",
		Message: "updated to v2.0.0",
	}
	if apiErr = api.reportUpdate(nodeID, agentTok, doneRep); apiErr == nil || apiErr.statusCode != 503 {
		t.Fatalf("expected 503 on succeeded report during SQLite fault, got: %+v", apiErr)
	}
	store.mu.RLock()
	p = store.profiles[nodeID]
	if p.AgentUpdate == nil || p.AgentUpdateState != agentUpdateStateUpdating {
		store.mu.RUnlock()
		t.Fatalf("expected terminal fault rollback to updating with instruction preserved, got state=%q upd=%+v", p.AgentUpdateState, p.AgentUpdate)
	}
	store.mu.RUnlock()
	assertFaultStoreInvariants(t, store, "upd-phase2-rollback")

	// Recover SQLite and retry terminal "succeeded" report.
	setTestSQLiteReadOnly(t, store, false)
	if apiErr = api.reportUpdate(nodeID, agentTok, doneRep); apiErr != nil {
		t.Fatalf("retry succeeded report failed after recovery: %+v", apiErr)
	}
	// Duplicate terminal delivery must be idempotent (nil error, no conflict).
	if apiErr = api.reportUpdate(nodeID, agentTok, doneRep); apiErr != nil {
		t.Fatalf("duplicate succeeded report should be deduplicated, got: %+v", apiErr)
	}
	assertFaultStoreInvariants(t, store, "upd-phase2-recovered")

	// Phase 3: Transient fault specifically on the agent_update_reports side table heals on tick recovery.
	setTestSQLiteReadOnly(t, store, true)
	nowU := time.Now().Unix()
	store.recordAgentUpdateDedup(nodeID, "upd-side-fault", agentUpdateStateSucceeded, "v2.1.0", "side table test", nowU)
	if !store.HasPendingPersist() {
		t.Fatalf("expected HasPendingPersist() == true after failed side-table upsert")
	}
	if !store.isDuplicateAgentUpdateReport(nodeID, agentUpdateStateSucceeded, AgentUpdateReport{ID: "upd-side-fault", Version: "v2.1.0", Message: "side table test"}, time.Unix(nowU, 0)) {
		t.Fatalf("expected in-memory dedup to block duplicate even while side-table write is pending")
	}

	setTestSQLiteReadOnly(t, store, false)
	runner := &tickRunner{}
	runner.runOnce(store, hub, time.Now().Add(2*time.Second))
	if store.HasPendingPersist() {
		t.Fatalf("expected tickRunner.runOnce to flush dirty agent_update_reports side table")
	}
	assertFaultStoreInvariants(t, store, "upd-phase3-recovered")

	if err := store.Close(); err != nil {
		t.Fatalf("store.Close: %v", err)
	}

	// Reload into fresh Store and confirm both terminal dedup records survived restart.
	reloaded := openTestSQLiteFaultStore(t, dbPath, "boot-tok-upd")
	defer func() { _ = reloaded.Close() }()
	reloaded.ensureAgentUpdateDedupLoaded()
	checkNow := time.Unix(nowU+5, 0)
	if !reloaded.isDuplicateAgentUpdateReport(nodeID, agentUpdateStateSucceeded, doneRep, checkNow) {
		t.Fatalf("reloaded store lost upd-fault-1 terminal dedup record")
	}
	if !reloaded.isDuplicateAgentUpdateReport(nodeID, agentUpdateStateSucceeded, AgentUpdateReport{ID: "upd-side-fault", Version: "v2.1.0", Message: "side table test"}, checkNow) {
		t.Fatalf("reloaded store lost upd-side-fault side-table dedup record")
	}
	assertFaultStoreInvariants(t, reloaded, "upd-reloaded")
}

func TestSQLitePersistenceFaultRecoveryTelegramBotOffset(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), stateDBFileName)
	store := openTestSQLiteFaultStore(t, dbPath, "boot-tok-tg")
	hub := &Hub{clients: map[*websocket.Conn]*hubClient{}}

	const botKey = "tg-bot-fault-key"
	store.saveTelegramBotOffset(botKey, 100)
	if got := store.telegramBotOffset(botKey); got != 100 {
		t.Fatalf("expected initial offset 100, got %d", got)
	}

	// Inject transient SQLite fault and advance offset to 150.
	setTestSQLiteReadOnly(t, store, true)
	store.saveTelegramBotOffset(botKey, 150)
	if got := store.telegramBotOffset(botKey); got != 150 {
		t.Fatalf("expected in-memory offset to advance to 150 during fault, got %d", got)
	}
	if !store.HasPendingPersist() {
		t.Fatalf("expected HasPendingPersist() == true after failed telegram offset write")
	}

	// Stale lower ID must never regress watermark.
	store.saveTelegramBotOffset(botKey, 120)
	if got := store.telegramBotOffset(botKey); got != 150 {
		t.Fatalf("expected offset to stay monotonic at 150, got %d", got)
	}
	assertFaultStoreInvariants(t, store, "tg-during-fault")

	// Path A: Restore SQLite and re-save exact same ID (150); must persist instead of skipping.
	setTestSQLiteReadOnly(t, store, false)
	store.saveTelegramBotOffset(botKey, 150)
	if store.HasPendingPersist() {
		t.Fatalf("expected re-calling saveTelegramBotOffset(150) after recovery to flush SQLite and clear HasPendingPersist")
	}
	diskVal, err := loadSQLiteTelegramBotOffset(dbPath, nil, botKey)
	if err != nil || diskVal != 150 {
		t.Fatalf("expected disk telegram offset 150 after Path A retry, got val=%d err=%v", diskVal, err)
	}

	// Path B: Inject fault again, advance to 200, restore SQLite, and let tickRunner flush automatically.
	setTestSQLiteReadOnly(t, store, true)
	store.saveTelegramBotOffset(botKey, 200)
	if !store.HasPendingPersist() {
		t.Fatalf("expected HasPendingPersist() == true for unpersisted offset 200")
	}
	setTestSQLiteReadOnly(t, store, false)
	runner := &tickRunner{}
	runner.runOnce(store, hub, time.Now().Add(2*time.Second))
	if store.HasPendingPersist() {
		t.Fatalf("expected tickRunner.runOnce to flush offset 200 to SQLite")
	}
	assertFaultStoreInvariants(t, store, "tg-after-tick-recovery")

	if err := store.Close(); err != nil {
		t.Fatalf("store.Close: %v", err)
	}

	// Reload from disk and verify offset 200 persisted durably.
	reloaded := openTestSQLiteFaultStore(t, dbPath, "boot-tok-tg")
	defer func() { _ = reloaded.Close() }()
	if got := reloaded.telegramBotOffset(botKey); got != 200 {
		t.Fatalf("expected reloaded telegram offset 200, got %d", got)
	}
	assertFaultStoreInvariants(t, reloaded, "tg-reloaded")
}

func TestSQLitePersistenceFaultRecoveryCloseFlushAndErrorSurface(t *testing.T) {
	t.Run("CloseFlushesRecoveredMainAndSideTables", func(t *testing.T) {
		dbPath := filepath.Join(t.TempDir(), stateDBFileName)
		store := openTestSQLiteFaultStore(t, dbPath, "boot-tok-close")

		setTestSQLiteReadOnly(t, store, true)
		if _, err := store.UpdateSettings(SettingsUpdate{SiteTitle: new("Flushed On Close")}); !errors.Is(err, errPersistFailed) {
			t.Fatalf("expected errPersistFailed, got %v", err)
		}
		store.saveTelegramBotOffset("bot-close", 77)
		store.recordAgentUpdateDedup("n-close", "upd-close", agentUpdateStateFailed, "v3.0.0", "checksum mismatch", time.Now().Unix())
		if !store.HasPendingPersist() {
			t.Fatalf("expected HasPendingPersist() == true before recovery")
		}
		assertFaultStoreInvariants(t, store, "close-before-recovery")

		// Recover SQLite and immediately Close() without any tickRunner or new mutations.
		setTestSQLiteReadOnly(t, store, false)
		if err := store.Close(); err != nil {
			t.Fatalf("expected clean Close() after recovery, got: %v", err)
		}

		reloaded := openTestSQLiteFaultStore(t, dbPath, "boot-tok-close")
		defer func() { _ = reloaded.Close() }()
		if reloaded.settings.SiteTitle != "Flushed On Close" {
			t.Fatalf("expected SiteTitle=%q after Close flush, got %q", "Flushed On Close", reloaded.settings.SiteTitle)
		}
		if got := reloaded.telegramBotOffset("bot-close"); got != 77 {
			t.Fatalf("expected telegram offset 77 after Close flush, got %d", got)
		}
		reloaded.ensureAgentUpdateDedupLoaded()
		if !reloaded.isDuplicateAgentUpdateReport("n-close", agentUpdateStateFailed, AgentUpdateReport{ID: "upd-close", Version: "v3.0.0", Message: "checksum mismatch"}, time.Now()) {
			t.Fatalf("expected agent update dedup row to be flushed on Close()")
		}
		assertFaultStoreInvariants(t, reloaded, "close-reloaded")
	})

	t.Run("CloseSurfacesErrorWhenStillReadOnly", func(t *testing.T) {
		dbPath := filepath.Join(t.TempDir(), stateDBFileName)
		store := openTestSQLiteFaultStore(t, dbPath, "boot-tok-close-err")

		setTestSQLiteReadOnly(t, store, true)
		if _, err := store.UpdateSettings(SettingsUpdate{SiteTitle: new("Unflushable")}); !errors.Is(err, errPersistFailed) {
			t.Fatalf("expected errPersistFailed, got %v", err)
		}
		assertFaultStoreInvariants(t, store, "close-err-before-close")

		if err := store.Close(); !errors.Is(err, errPersistFailed) {
			t.Fatalf("expected Close() to surface errPersistFailed when DB stays readonly, got: %v", err)
		}
		// Original committed DB on disk must remain valid and loadable.
		reloaded := openTestSQLiteFaultStore(t, dbPath, "boot-tok-close-err")
		defer func() { _ = reloaded.Close() }()
		if reloaded.settings.SiteTitle != "Initial Site" {
			t.Fatalf("expected original committed SiteTitle=%q to survive intact, got %q", "Initial Site", reloaded.settings.SiteTitle)
		}
		assertFaultStoreInvariants(t, reloaded, "close-err-reloaded")
	})
}

func TestSQLiteEnsureAgentUpdateDedupLoadedRetriesAfterTransientReadFault(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), stateDBFileName)
	nowU := time.Now().Unix()
	seed := openTestSQLiteFaultStore(t, dbPath, "boot-tok-dedup-read")
	seed.recordAgentUpdateDedup("node-load-retry", "upd-load-1", agentUpdateStateSucceeded, "v2.0.0", "ok", nowU)
	if err := seed.Close(); err != nil {
		t.Fatalf("seed.Close: %v", err)
	}

	reloaded := openTestSQLiteFaultStore(t, dbPath, "boot-tok-dedup-read")
	defer func() { _ = reloaded.Close() }()

	// Deterministically fail SQLite read by closing the live stateDB handle temporarily.
	reloaded.persistMu.Lock()
	_ = closeSQLiteStateDB(reloaded.stateDB)
	reloaded.persistMu.Unlock()

	reloaded.ensureAgentUpdateDedupLoaded()
	reloaded.mu.RLock()
	latched := reloaded.agentUpdateDedupLoaded
	reloaded.mu.RUnlock()
	if latched {
		t.Fatalf("ensureAgentUpdateDedupLoaded must not latch agentUpdateDedupLoaded=true after a transient SQLite read error")
	}

	// Restore a healthy SQLite handle and retry: persisted dedup row must load cleanly.
	freshDB, err := openSQLiteStateDB(dbPath, true)
	if err != nil {
		t.Fatalf("reopen stateDB: %v", err)
	}
	reloaded.persistMu.Lock()
	reloaded.stateDB = freshDB
	reloaded.persistMu.Unlock()

	reloaded.ensureAgentUpdateDedupLoaded()
	reloaded.mu.RLock()
	latched = reloaded.agentUpdateDedupLoaded
	reloaded.mu.RUnlock()
	if !latched {
		t.Fatalf("expected agentUpdateDedupLoaded=true after successful retry")
	}
	if !reloaded.isDuplicateAgentUpdateReport("node-load-retry", agentUpdateStateSucceeded, AgentUpdateReport{
		ID:      "upd-load-1",
		Version: "v2.0.0",
		Message: "ok",
	}, time.Unix(nowU+5, 0)) {
		t.Fatalf("expected persisted upd-load-1 dedup entry to be loaded after read recovery")
	}
	assertFaultStoreInvariants(t, reloaded, "dedup-load-recovered")
}

func TestSQLiteDeleteNodeAndClearNodesDedupFaultRecovery(t *testing.T) {
	t.Run("DeleteNodeAndPendingSideTableDeleteRecoverWithoutResurrection", func(t *testing.T) {
		dbPath := filepath.Join(t.TempDir(), stateDBFileName)
		store := openTestSQLiteFaultStore(t, dbPath, "boot-tok-del")
		hub := &Hub{clients: map[*websocket.Conn]*hubClient{}}
		nowU := time.Now().Unix()

		store.mu.Lock()
		store.nodes["node-del-1"] = NodeState{Stats: metrics.NodeStats{NodeID: "node-del-1"}, LastSeen: time.Now()}
		store.profiles["node-del-1"] = &NodeProfile{ServerID: "srv-del-1", AlertEnabled: new(true)}
		store.nodes["node-keep-1"] = NodeState{Stats: metrics.NodeStats{NodeID: "node-keep-1"}, LastSeen: time.Now()}
		store.profiles["node-keep-1"] = &NodeProfile{ServerID: "srv-keep-1", AlertEnabled: new(true)}
		store.mu.Unlock()
		if err := store.persist(); err != nil {
			t.Fatalf("seed persist: %v", err)
		}
		store.recordAgentUpdateDedup("node-del-1", "upd-del-old", agentUpdateStateSucceeded, "v1.1.0", "ok", nowU)
		store.recordAgentUpdateDedup("node-keep-1", "upd-keep-1", agentUpdateStateSucceeded, "v1.1.0", "ok", nowU)

		// Inject SQLite write fault during deleteAgentUpdateDedup: must clear memory and queue pending SQLite delete.
		setTestSQLiteReadOnly(t, store, true)
		store.deleteAgentUpdateDedup("node-del-1")
		if !store.HasPendingPersist() {
			t.Fatalf("expected HasPendingPersist() == true when side-table delete fails transiently")
		}
		if store.isDuplicateAgentUpdateReport("node-del-1", agentUpdateStateSucceeded, AgentUpdateReport{ID: "upd-del-old", Version: "v1.1.0", Message: "ok"}, time.Unix(nowU+1, 0)) {
			t.Fatalf("deleted node's in-memory dedup entry must be cleared immediately")
		}
		// Record a brand-new post-delete dedup entry for node-del-1 while SQLite is still readonly.
		store.recordAgentUpdateDedup("node-del-1", "upd-del-new", agentUpdateStateSucceeded, "v1.2.0", "new", nowU+2)

		// Restore SQLite and flush via tickRunner: pending delete must execute BEFORE new upsert.
		setTestSQLiteReadOnly(t, store, false)
		runner := &tickRunner{}
		runner.runOnce(store, hub, time.Now().Add(2*time.Second))
		if store.HasPendingPersist() {
			t.Fatalf("expected tickRunner.runOnce to flush pending dedup delete + post-delete upsert")
		}
		assertFaultStoreInvariants(t, store, "del-side-recovered")

		// Also verify normal DeleteNode cleans up node-del-1's dedup records end-to-end.
		if deleted, err := store.DeleteNode("node-del-1"); err != nil || !deleted {
			t.Fatalf("DeleteNode failed: deleted=%v err=%v", deleted, err)
		}
		if err := store.Close(); err != nil {
			t.Fatalf("store.Close: %v", err)
		}

		reloaded := openTestSQLiteFaultStore(t, dbPath, "boot-tok-del")
		defer func() { _ = reloaded.Close() }()
		reloaded.ensureAgentUpdateDedupLoaded()
		checkAt := time.Unix(nowU+10, 0)
		if reloaded.isDuplicateAgentUpdateReport("node-del-1", agentUpdateStateSucceeded, AgentUpdateReport{ID: "upd-del-old", Version: "v1.1.0", Message: "ok"}, checkAt) {
			t.Fatalf("old dedup row for deleted node resurrected after restart")
		}
		if reloaded.isDuplicateAgentUpdateReport("node-del-1", agentUpdateStateSucceeded, AgentUpdateReport{ID: "upd-del-new", Version: "v1.2.0", Message: "new"}, checkAt) {
			t.Fatalf("post-delete dedup row for DeleteNode target resurrected after restart")
		}
		if !reloaded.isDuplicateAgentUpdateReport("node-keep-1", agentUpdateStateSucceeded, AgentUpdateReport{ID: "upd-keep-1", Version: "v1.1.0", Message: "ok"}, checkAt) {
			t.Fatalf("unrelated node-keep-1 dedup row was unexpectedly lost")
		}
		assertFaultStoreInvariants(t, reloaded, "del-reloaded")
	})

	t.Run("ClearAllPendingDeleteFlushesBeforePostClearUpsert", func(t *testing.T) {
		dbPath := filepath.Join(t.TempDir(), stateDBFileName)
		store := openTestSQLiteFaultStore(t, dbPath, "boot-tok-clear")
		nowU := time.Now().Unix()

		store.recordAgentUpdateDedup("n-old-a", "upd-a", agentUpdateStateSucceeded, "v1.0.0", "ok", nowU)
		store.recordAgentUpdateDedup("n-old-b", "upd-b", agentUpdateStateFailed, "v1.0.0", "err", nowU)

		// Transient SQLite fault during clear-all dedup delete.
		setTestSQLiteReadOnly(t, store, true)
		store.deleteAgentUpdateDedup("")
		if !store.HasPendingPersist() {
			t.Fatalf("expected HasPendingPersist() == true after failed clear-all dedup delete")
		}
		// Restore SQLite and immediately record a new node's dedup entry via recordAgentUpdateDedup:
		// pending clear-all must flush FIRST so the new entry is preserved and old entries do not resurrect.
		setTestSQLiteReadOnly(t, store, false)
		store.recordAgentUpdateDedup("n-new-c", "upd-c", agentUpdateStateSucceeded, "v2.0.0", "ok", nowU+5)
		if store.HasPendingPersist() {
			t.Fatalf("expected recordAgentUpdateDedup after recovery to flush pending clear-all and new upsert cleanly")
		}
		if err := store.Close(); err != nil {
			t.Fatalf("store.Close: %v", err)
		}

		reloaded := openTestSQLiteFaultStore(t, dbPath, "boot-tok-clear")
		defer func() { _ = reloaded.Close() }()
		reloaded.ensureAgentUpdateDedupLoaded()
		checkAt := time.Unix(nowU+10, 0)
		if reloaded.isDuplicateAgentUpdateReport("n-old-a", agentUpdateStateSucceeded, AgentUpdateReport{ID: "upd-a", Version: "v1.0.0", Message: "ok"}, checkAt) {
			t.Fatalf("cleared n-old-a dedup row resurrected after restart")
		}
		if reloaded.isDuplicateAgentUpdateReport("n-old-b", agentUpdateStateFailed, AgentUpdateReport{ID: "upd-b", Version: "v1.0.0", Message: "err"}, checkAt) {
			t.Fatalf("cleared n-old-b dedup row resurrected after restart")
		}
		if !reloaded.isDuplicateAgentUpdateReport("n-new-c", agentUpdateStateSucceeded, AgentUpdateReport{ID: "upd-c", Version: "v2.0.0", Message: "ok"}, checkAt) {
			t.Fatalf("post-clear n-new-c dedup row was lost")
		}
		assertFaultStoreInvariants(t, reloaded, "clear-reloaded")
	})
}
