package server

import (
	"errors"
	"fmt"
	"log"
	"math"
	"os"
	"reflect"
	"slices"
	"strings"
	"time"
)

// runtimeStrictInvariantsEnabled returns true when VITALS_STRICT_INVARIANTS is enabled
// ("1" or "true", case-insensitive), activating production Design-by-Contract checks.
func runtimeStrictInvariantsEnabled() bool {
	v := strings.TrimSpace(os.Getenv("VITALS_STRICT_INVARIANTS"))
	return v == "1" || strings.EqualFold(v, "true")
}

// VerifyInvariants checks executable Design-by-Contract structural invariants
// across Store state. Returned errors are non-nil iff an invariant is violated.
func (st *Store) VerifyInvariants() error {
	if st == nil {
		return errors.New("store is nil")
	}
	st.mu.RLock()
	defer st.mu.RUnlock()

	// 1. Persistence generation monotonicity.
	if st.persistedGen > st.persistDirtyGen {
		return fmt.Errorf("persistedGen (%d) > persistDirtyGen (%d)", st.persistedGen, st.persistDirtyGen)
	}

	// 2. GroupTree <-> Groups canonical consistency.
	normTree := normalizeGroupTree(st.settings.GroupTree)
	if len(normTree) != len(st.settings.GroupTree) || (len(normTree) > 0 && !reflect.DeepEqual(normTree, st.settings.GroupTree)) {
		return fmt.Errorf("GroupTree is not canonical: got=%+v normalized=%+v", st.settings.GroupTree, normTree)
	}
	flatGroups := flattenGroupTree(st.settings.GroupTree)
	if !slices.Equal(flatGroups, st.settings.Groups) {
		return fmt.Errorf("Groups %v does not match flattenGroupTree(GroupTree) %v", st.settings.Groups, flatGroups)
	}

	// 3. AlertRules structural sanity & active rule index.
	seenRuleIDs := make(map[string]struct{}, len(st.settings.AlertRules))
	enabledNonOffline := make(map[string]AlertRule, len(st.settings.AlertRules))
	offlineRuleCount := 0
	for _, r := range st.settings.AlertRules {
		if strings.TrimSpace(r.ID) == "" {
			return fmt.Errorf("alert rule has empty ID: %+v", r)
		}
		if _, dup := seenRuleIDs[r.ID]; dup {
			return fmt.Errorf("duplicate alert rule ID %q", r.ID)
		}
		seenRuleIDs[r.ID] = struct{}{}
		if r.Metric == alertMetricOffline {
			offlineRuleCount++
			continue
		}
		if r.DurationSec < 0 {
			return fmt.Errorf("alert rule %q has negative DurationSec=%d", r.ID, r.DurationSec)
		}
		if math.IsNaN(r.Threshold) || math.IsInf(r.Threshold, 0) || r.Threshold < 0 {
			return fmt.Errorf("alert rule %q has invalid Threshold=%v", r.ID, r.Threshold)
		}
		if math.IsNaN(r.Ratio) || math.IsInf(r.Ratio, 0) || r.Ratio <= 0 || r.Ratio > 1 {
			return fmt.Errorf("alert rule %q has out-of-range Ratio=%v", r.ID, r.Ratio)
		}
		if r.Enabled {
			enabledNonOffline[r.ID] = r
		}
	}
	if offlineRuleCount > 1 {
		return fmt.Errorf("expected at most 1 offline alert rule, got %d", offlineRuleCount)
	}

	// 4. Nodes map key & timestamp consistency.
	for id, node := range st.nodes {
		if node.Stats.NodeID != id {
			return fmt.Errorf("nodes[%q].Stats.NodeID = %q (map key mismatch)", id, node.Stats.NodeID)
		}
		if !node.FirstSeen.IsZero() && !node.LastSeen.IsZero() && node.LastSeen.Before(node.FirstSeen) {
			return fmt.Errorf("node %q has LastSeen (%v) before FirstSeen (%v)", id, node.LastSeen, node.FirstSeen)
		}
	}

	// 5. No orphan or invalid alertStates entries.
	for key, as := range st.alertStates {
		nID, rID, ok := parseRuleStateKey(key)
		if !ok {
			return fmt.Errorf("alertStates has unparseable key %q", key)
		}
		if _, exists := st.nodes[nID]; !exists {
			return fmt.Errorf("orphan alertStates[%q]: node %q does not exist", key, nID)
		}
		rule, active := enabledNonOffline[rID]
		if !active {
			return fmt.Errorf("orphan alertStates[%q]: rule %q is disabled, deleted, or offline", key, rID)
		}
		if as.State != ruleStateOK && as.State != ruleStateFiring {
			return fmt.Errorf("alertStates[%q] has invalid state %q", key, as.State)
		}
		if as.RetryCount < 0 {
			return fmt.Errorf("alertStates[%q] has negative RetryCount=%d", key, as.RetryCount)
		}
		p := st.profiles[nID]
		if !isAlertEnabled(p) {
			return fmt.Errorf("orphan alertStates[%q]: alerts disabled for node %q", key, nID)
		}
		if !ruleScopeMatches(rule.Scope, nID, p) {
			return fmt.Errorf("orphan alertStates[%q]: node %q outside rule %q scope", key, nID, rID)
		}
		if rule.Repeat != alertRepeatBackoff && !as.NextRepeatAt.IsZero() {
			return fmt.Errorf("alertStates[%q] has non-zero NextRepeatAt for non-backoff rule", key)
		}
	}

	// 6. No orphan or malformed ruleSamples entries.
	for sk, samples := range st.ruleSamples {
		if _, exists := st.nodes[sk.nodeID]; !exists {
			return fmt.Errorf("orphan ruleSamples[%+v]: node does not exist", sk)
		}
		rule, active := enabledNonOffline[sk.ruleID]
		if !active || !alertRuleMetricTable[rule.Metric].threshold {
			return fmt.Errorf("orphan ruleSamples[%+v]: rule is not an enabled threshold rule", sk)
		}
		if !isAlertEnabled(st.profiles[sk.nodeID]) {
			return fmt.Errorf("orphan ruleSamples[%+v]: alerts disabled for node", sk)
		}
		for i, sm := range samples {
			if sm.endAt.Before(sm.startAt) {
				return fmt.Errorf("ruleSamples[%+v][%d] has endAt (%v) < startAt (%v)", sk, i, sm.endAt, sm.startAt)
			}
			if i > 0 && sm.startAt.Before(samples[i-1].endAt) {
				return fmt.Errorf("ruleSamples[%+v][%d] startAt (%v) < prev endAt (%v)", sk, i, sm.startAt, samples[i-1].endAt)
			}
		}
	}

	// 7. No orphan alerted entries.
	for nID := range st.alerted {
		if _, exists := st.nodes[nID]; !exists {
			return fmt.Errorf("orphan alerted[%q]: node does not exist", nID)
		}
		if !isAlertEnabled(st.profiles[nID]) {
			return fmt.Errorf("orphan alerted[%q]: alerts disabled for node", nID)
		}
	}

	// 8. No orphan configRefresh entries.
	for id := range st.configRefresh {
		if strings.TrimSpace(id) == "" || st.profiles[id] == nil {
			return fmt.Errorf("orphan configRefresh[%q]: profile does not exist", id)
		}
	}

	// 9. Profiles: AgentUpdate == nil iff idle/terminal, non-negative counters, valid fields.
	for id, p := range st.profiles {
		if p == nil {
			return fmt.Errorf("profiles[%q] is nil", id)
		}
		updState := strings.ToLower(strings.TrimSpace(p.AgentUpdateState))
		idleOrTerminal := updState == "" || isAgentUpdateTerminalState(updState)
		if (p.AgentUpdate == nil) != idleOrTerminal {
			return fmt.Errorf("profile %q AgentUpdate/state mismatch: AgentUpdate=%v state=%q", id, p.AgentUpdate != nil, p.AgentUpdateState)
		}
		if p.AgentUpdate == nil {
			if p.AgentUpdateLeaseUntil != 0 {
				return fmt.Errorf("profile %q has non-zero AgentUpdateLeaseUntil=%d when AgentUpdate==nil", id, p.AgentUpdateLeaseUntil)
			}
		} else {
			if updState != agentUpdateStatePending && updState != agentUpdateStateUpdating && updState != agentUpdateStateRestarting {
				return fmt.Errorf("profile %q has invalid active AgentUpdateState=%q", id, p.AgentUpdateState)
			}
			if strings.TrimSpace(p.AgentUpdate.ID) == "" || strings.TrimSpace(p.AgentUpdate.Version) == "" {
				return fmt.Errorf("profile %q active AgentUpdate missing ID/Version: %+v", id, *p.AgentUpdate)
			}
			if p.AgentUpdateLeaseUntil < 0 {
				return fmt.Errorf("profile %q has negative AgentUpdateLeaseUntil=%d", id, p.AgentUpdateLeaseUntil)
			}
			if (updState == agentUpdateStateUpdating || updState == agentUpdateStateRestarting) && p.AgentUpdateLeaseUntil <= 0 {
				return fmt.Errorf("profile %q in active state %q has non-positive lease=%d", id, updState, p.AgentUpdateLeaseUntil)
			}
		}
		if p.NetSpeedMbps < 0 || p.ExpireAt < 0 || p.RenewIntervalSec < 0 || p.TestIntervalSec < 0 || (p.DiskCheckIntervalSec < 0 && p.DiskCheckIntervalSec != disabledDiskCheckIntervalSec) {
			return fmt.Errorf("profile %q has negative counter/interval: %+v", id, *p)
		}
		if !p.AutoRenew && p.RenewIntervalSec != 0 {
			return fmt.Errorf("profile %q has RenewIntervalSec=%d while AutoRenew=false", id, p.RenewIntervalSec)
		}
		if p.TrafficResetDay < 0 || p.TrafficResetDay > 31 {
			return fmt.Errorf("profile %q has invalid TrafficResetDay=%d", id, p.TrafficResetDay)
		}
		if lt := strings.TrimSpace(p.TrafficLimitType); lt != "" && !slices.Contains([]string{"sum", "up", "down", "max"}, lt) {
			return fmt.Errorf("profile %q has invalid TrafficLimitType=%q", id, p.TrafficLimitType)
		}
		if p.TrafficCounter != nil && p.TrafficCounter.CycleStart < 0 {
			return fmt.Errorf("profile %q has negative TrafficCounter.CycleStart=%d", id, p.TrafficCounter.CycleStart)
		}
	}

	return nil
}

// SanitizeLoadedState repairs hand-edited or legacy persisted state edge cases
// during startup so VerifyInvariants() holds immediately from boot.
func (st *Store) SanitizeLoadedState() {
	if st == nil {
		return
	}
	st.mu.Lock()
	defer st.mu.Unlock()

	if st.persistedGen > st.persistDirtyGen {
		st.persistedGen = st.persistDirtyGen
	}

	if len(st.settings.GroupTree) == 0 && len(st.settings.Groups) > 0 {
		st.settings.GroupTree = buildGroupTree(st.settings.Groups)
	} else if len(st.settings.GroupTree) > 0 {
		st.settings.GroupTree = normalizeGroupTree(st.settings.GroupTree)
	}
	st.settings.Groups = flattenGroupTree(st.settings.GroupTree)

	// Normalize/deduplicate alert rules defensively.
	offlineSec := sfMirrorOfflineSec(&st.settings)
	cleanRules := make([]AlertRule, 0, len(st.settings.AlertRules))
	seenRules := make(map[string]struct{}, len(st.settings.AlertRules))
	hasOffline := false
	for _, r := range st.settings.AlertRules {
		r.ID = strings.TrimSpace(r.ID)
		if r.ID == "" {
			continue
		}
		if _, dup := seenRules[r.ID]; dup {
			continue
		}
		if r.Metric == alertMetricOffline {
			if hasOffline {
				continue
			}
			hasOffline = true
			r = sfEnforceOfflineShape(r, offlineSec)
		} else {
			if r.DurationSec < 0 {
				r.DurationSec = 0
			}
			if math.IsNaN(r.Threshold) || math.IsInf(r.Threshold, 0) || r.Threshold < 0 {
				r.Threshold = 0
			}
			if math.IsNaN(r.Ratio) || math.IsInf(r.Ratio, 0) || r.Ratio <= 0 || r.Ratio > 1 {
				r.Ratio = 0.7
			}
		}
		seenRules[r.ID] = struct{}{}
		cleanRules = append(cleanRules, r)
	}
	st.settings.AlertRules = cleanRules

	for id, node := range st.nodes {
		node.Stats.NodeID = id
		if !node.FirstSeen.IsZero() && !node.LastSeen.IsZero() && node.LastSeen.Before(node.FirstSeen) {
			node.FirstSeen = node.LastSeen
		}
		st.nodes[id] = node
	}

	nowLease := max(int64(1), time.Now().Add(10*time.Minute).Unix())
	for id, p := range st.profiles {
		if p == nil {
			delete(st.profiles, id)
			continue
		}
		if p.NetSpeedMbps < 0 {
			p.NetSpeedMbps = 0
		}
		if p.ExpireAt < 0 {
			p.ExpireAt = 0
		}
		if p.RenewIntervalSec < 0 {
			p.RenewIntervalSec = 0
		}
		if p.TestIntervalSec < 0 {
			p.TestIntervalSec = 0
		}
		if p.DiskCheckIntervalSec < 0 && p.DiskCheckIntervalSec != disabledDiskCheckIntervalSec {
			p.DiskCheckIntervalSec = 0
		}
		if !p.AutoRenew {
			p.RenewIntervalSec = 0
		}
		if p.TrafficResetDay < 0 || p.TrafficResetDay > 31 {
			p.TrafficResetDay = 0
		}
		if lt := strings.TrimSpace(p.TrafficLimitType); lt != "" && !slices.Contains([]string{"sum", "up", "down", "max"}, lt) {
			p.TrafficLimitType = ""
		}
		if p.TrafficCounter != nil && p.TrafficCounter.CycleStart < 0 {
			p.TrafficCounter.CycleStart = 0
		}
		if p.AgentUpdate == nil || strings.TrimSpace(p.AgentUpdate.ID) == "" || strings.TrimSpace(p.AgentUpdate.Version) == "" {
			p.AgentUpdate = nil
			p.AgentUpdateLeaseUntil = 0
			if !isAgentUpdateTerminalState(p.AgentUpdateState) {
				p.AgentUpdateState = ""
			}
		} else {
			updState := strings.ToLower(strings.TrimSpace(p.AgentUpdateState))
			if updState != agentUpdateStatePending && updState != agentUpdateStateUpdating && updState != agentUpdateStateRestarting {
				updState = agentUpdateStatePending
			}
			p.AgentUpdateState = updState
			if p.AgentUpdateLeaseUntil < 0 {
				p.AgentUpdateLeaseUntil = 0
			}
			if (updState == agentUpdateStateUpdating || updState == agentUpdateStateRestarting) && p.AgentUpdateLeaseUntil <= 0 {
				p.AgentUpdateLeaseUntil = nowLease
			}
		}
	}

	enabledNonOffline := make(map[string]AlertRule, len(st.settings.AlertRules))
	for _, r := range st.settings.AlertRules {
		if r.Enabled && r.Metric != alertMetricOffline {
			enabledNonOffline[r.ID] = r
		}
	}

	for nID := range st.alerted {
		if _, exists := st.nodes[nID]; !exists || !isAlertEnabled(st.profiles[nID]) {
			delete(st.alerted, nID)
		}
	}

	for key, as := range st.alertStates {
		nID, rID, ok := parseRuleStateKey(key)
		if !ok {
			delete(st.alertStates, key)
			continue
		}
		if _, exists := st.nodes[nID]; !exists {
			delete(st.alertStates, key)
			continue
		}
		rule, active := enabledNonOffline[rID]
		p := st.profiles[nID]
		if !active || !isAlertEnabled(p) || !ruleScopeMatches(rule.Scope, nID, p) {
			delete(st.alertStates, key)
			continue
		}
		if as.State != ruleStateOK && as.State != ruleStateFiring {
			as.State = ruleStateOK
		}
		if as.RetryCount < 0 {
			as.RetryCount = 0
		}
		if rule.Repeat != alertRepeatBackoff && !as.NextRepeatAt.IsZero() {
			as.NextRepeatAt = time.Time{}
		}
		st.alertStates[key] = as
	}

	for sk := range st.ruleSamples {
		rule, active := enabledNonOffline[sk.ruleID]
		if _, exists := st.nodes[sk.nodeID]; !exists || !active || !alertRuleMetricTable[rule.Metric].threshold || !isAlertEnabled(st.profiles[sk.nodeID]) {
			delete(st.ruleSamples, sk)
		}
	}

	for id := range st.configRefresh {
		if strings.TrimSpace(id) == "" || st.profiles[id] == nil {
			delete(st.configRefresh, id)
		}
	}
}

func (st *Store) checkRuntimeInvariants(where string) error {
	if !runtimeStrictInvariantsEnabled() {
		return nil
	}
	err := st.VerifyInvariants()
	if err != nil {
		st.invariantViolations.Add(1)
		log.Printf("runtime store invariant violation (%s): %v", where, err)
	}
	return err
}
