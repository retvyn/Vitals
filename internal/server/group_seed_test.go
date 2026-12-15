package server

import (
	"path/filepath"
	"slices"
	"testing"
	"time"

	"vitals/internal/metrics"

	"github.com/gorilla/websocket"
)

func newGroupSeedTestStore(t *testing.T) (*Store, *agentAPI, string) {
	t.Helper()
	dir := t.TempDir()
	store := newTestStore(t)
	store.dataPath = filepath.Join(dir, stateDBFileName)
	store.settings.AgentToken = "bootstrap-group-seed-token"
	store.settings.Groups = nil
	store.settings.GroupTree = nil
	t.Cleanup(func() { _ = store.Close() })
	hub := &Hub{clients: make(map[*websocket.Conn]*hubClient)}
	return store, newAgentAPI(store, hub), store.settings.AgentToken
}

func TestAgentRegistrationRequiresAdminManagedAliasAndGroups(t *testing.T) {
	store, api, bootstrapToken := newGroupSeedTestStore(t)

	nodeID, nodeToken, apiErr := api.registerNormalized("node-admin-only-1", bootstrapToken)
	if apiErr != nil {
		t.Fatalf("registerNormalized failed: %+v", apiErr)
	}

	// 1. Fresh ingest defaults Alias to reported NodeName/Hostname and leaves node ungrouped.
	refresh, apiErr := api.ingest(metrics.NodeStats{
		NodeID:    nodeID,
		NodeName:  "qa-host",
		Hostname:  "qa-host.local",
		Timestamp: time.Now().Unix(),
		CPU:       metrics.CPUInfo{UsagePercent: 18, Cores: 2},
	}, nodeToken)
	if apiErr != nil {
		t.Fatalf("ingest failed: %+v", apiErr)
	}
	if refresh {
		t.Fatalf("expected no refresh needed on initial ungrouped ingest")
	}

	store.mu.RLock()
	p := store.profiles[nodeID]
	gotAlias, gotGroup, gotGroups := p.Alias, p.Group, slices.Clone(p.Groups)
	gotSettingsGroups := slices.Clone(store.settings.Groups)
	gotSettingsTree := slices.Clone(store.settings.GroupTree)
	store.mu.RUnlock()

	if gotAlias != "qa-host" || gotGroup != "" || len(gotGroups) != 0 {
		t.Fatalf("expected default alias=qa-host and empty groups, got alias=%q group=%q groups=%v", gotAlias, gotGroup, gotGroups)
	}
	if len(gotSettingsGroups) != 0 || len(gotSettingsTree) != 0 {
		t.Fatalf("expected zero auto-created groups on fresh server, got groups=%v tree=%+v", gotSettingsGroups, gotSettingsTree)
	}

	// 2. Updating alias alone in Admin Console does not force an Agent config refresh.
	newAlias := "HK Primary Edge"
	if _, ok, err := store.UpdateProfile(nodeID, NodeProfileUpdate{Alias: &newAlias}); err != nil || !ok {
		t.Fatalf("UpdateProfile alias failed: ok=%v err=%v", ok, err)
	}
	if store.HasPendingAgentConfigRefresh(nodeID) {
		t.Fatalf("expected alias-only update not to queue unnecessary Agent config refresh")
	}

	// 3. Assigning group via Admin Console updates profile and queues Agent config refresh for group-scoped probes.
	tree := []GroupNode{{Name: "Production", Children: []GroupNode{{Name: "HK"}}}}
	catalog := []TestCatalogItem{{
		ID: "probe-prod-hk", Name: "CF-HK", Type: "tcp", Host: "1.1.1.1", Port: 443, IntervalSec: 15,
		Scope: &AlertScope{Mode: alertScopeInclude, Groups: []string{"Production:HK"}},
	}}
	if _, err := store.UpdateSettings(SettingsUpdate{GroupTree: &tree, TestCatalog: &catalog}); err != nil {
		t.Fatalf("UpdateSettings failed: %v", err)
	}
	assigned := []string{"Production:HK"}
	if _, ok, err := store.UpdateProfile(nodeID, NodeProfileUpdate{Groups: &assigned}); err != nil || !ok {
		t.Fatalf("UpdateProfile groups failed: ok=%v err=%v", ok, err)
	}
	if !store.HasPendingAgentConfigRefresh(nodeID) {
		t.Fatalf("expected group assignment to queue Agent config refresh for scoped probes")
	}

	cfg, _ := store.DeliverAgentConfig(nodeID, false)
	if len(cfg.Tests) != 1 || cfg.Tests[0].Name != "CF-HK" {
		t.Fatalf("expected group-scoped probe delivered after admin group assignment, got %+v", cfg.Tests)
	}
	if store.HasPendingAgentConfigRefresh(nodeID) {
		t.Fatalf("expected refresh flag cleared after DeliverAgentConfig")
	}
}
