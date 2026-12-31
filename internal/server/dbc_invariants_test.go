package server

import (
	"cmp"
	"errors"
	"fmt"
	"math/rand/v2"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"vitals/internal/metrics"
	"vitals/internal/updater"
)

// checkStoreInvariants verifies executable Design-by-Contract structural postconditions
// across Store state. Returned errors are non-nil iff an invariant is violated.
func checkStoreInvariants(st *Store) error {
	return st.VerifyInvariants()
}

func assertStoreInvariants(t testing.TB, st *Store) {
	t.Helper()
	if err := checkStoreInvariants(st); err != nil {
		t.Fatalf("Design-by-Contract Store invariant violated: %v", err)
	}
}

// shrinkCommandSequence performs deterministic delta-debugging (ddmin) minimization
// on a failing operation sequence without any external dependency.
func shrinkCommandSequence[Op any](ops []Op, run func([]Op) error) ([]Op, error) {
	best := slices.Clone(ops)
	bestErr := run(best)
	if bestErr == nil {
		return best, nil
	}
	granularity := 2
	for len(best) >= 2 {
		reduced := false
		chunkSize := max(1, len(best)/granularity)
		for start := 0; start < len(best); start += chunkSize {
			end := min(len(best), start+chunkSize)
			if start == 0 && end == len(best) {
				continue
			}
			cand := make([]Op, 0, len(best)-(end-start))
			cand = append(cand, best[:start]...)
			cand = append(cand, best[end:]...)
			if err := run(cand); err != nil {
				best, bestErr, reduced = cand, err, true
				granularity = max(2, granularity-1)
				break
			}
		}
		if !reduced {
			if granularity >= len(best) {
				break
			}
			granularity = min(len(best), granularity*2)
		}
	}
	return best, bestErr
}

func TestDbCStoreInvariantsAndShrinker(t *testing.T) {
	t.Parallel()

	t.Run("assertStoreInvariants_passes_on_clean_lifecycle", func(t *testing.T) {
		t.Parallel()
		st := newTestStore(t)
		st.dataPath = filepath.Join(t.TempDir(), stateDBFileName)
		assertStoreInvariants(t, st)

		tree := []GroupNode{{Name: "Prod", Children: []GroupNode{{Name: "Edge"}, {Name: "DB"}}}}
		if _, err := st.UpdateSettings(SettingsUpdate{GroupTree: &tree}); err != nil {
			t.Fatalf("UpdateSettings(GroupTree) failed: %v", err)
		}
		assertStoreInvariants(t, st)

		if _, _, err := st.updateNodeStats(metrics.NodeStats{
			NodeID: "n1", Hostname: "edge-1", AgentRemoteUpdate: true,
			CPU: metrics.CPUInfo{UsagePercent: 25}, Memory: metrics.MemInfo{Total: 1 << 30, UsedPercent: 30},
		}); err != nil {
			t.Fatalf("updateNodeStats failed: %v", err)
		}
		assertStoreInvariants(t, st)

		hide := true
		if _, ok, err := st.UpdateProfile("n1", NodeProfileUpdate{HideFromAll: &hide, Groups: &[]string{"Prod/Edge"}}); err != nil || !ok {
			t.Fatalf("UpdateProfile failed: ok=%v err=%v", ok, err)
		}
		assertStoreInvariants(t, st)

		if _, err := st.DeleteNode("n1"); err != nil {
			t.Fatalf("DeleteNode failed: %v", err)
		}
		assertStoreInvariants(t, st)

		if err := st.ClearNodes(); err != nil {
			t.Fatalf("ClearNodes failed: %v", err)
		}
		assertStoreInvariants(t, st)
	})

	t.Run("checkStoreInvariants_detects_each_structural_violation", func(t *testing.T) {
		t.Parallel()
		cases := []struct {
			name    string
			corrupt func(*Store)
			wantSub string
		}{
			{
				name:    "persistedGen_exceeds_persistDirtyGen",
				corrupt: func(s *Store) { s.persistedGen = 5; s.persistDirtyGen = 2 },
				wantSub: "persistedGen",
			},
			{
				name: "group_tree_groups_desync",
				corrupt: func(s *Store) {
					s.settings.GroupTree = []GroupNode{{Name: "Prod"}}
					s.settings.Groups = []string{"Staging"}
				},
				wantSub: "flattenGroupTree",
			},
			{
				name: "orphan_alert_state_missing_node",
				corrupt: func(s *Store) {
					s.settings.AlertRules = append(s.settings.AlertRules, AlertRule{ID: "r1", Enabled: true, Metric: alertMetricCPU, Op: alertOpGT, Threshold: 80, Ratio: 0.7, Scope: AlertScope{Mode: alertScopeAll}})
					s.alertStates[ruleStateKey("ghost", "r1")] = RuleAlertState{State: ruleStateFiring}
				},
				wantSub: "orphan alertStates",
			},
			{
				name: "orphan_rule_sample_disabled_rule",
				corrupt: func(s *Store) {
					s.nodes["n1"] = NodeState{Stats: metrics.NodeStats{NodeID: "n1"}}
					s.profiles["n1"] = &NodeProfile{AlertEnabled: new(true)}
					s.ruleSamples[ruleSampleKey{"n1", "deleted-rule"}] = []ruleSample{{startAt: time.Now(), endAt: time.Now(), violated: true}}
				},
				wantSub: "orphan ruleSamples",
			},
			{
				name: "orphan_config_refresh",
				corrupt: func(s *Store) {
					s.configRefresh["ghost-node"] = struct{}{}
				},
				wantSub: "orphan configRefresh",
			},
			{
				name: "agent_update_non_nil_when_terminal",
				corrupt: func(s *Store) {
					s.profiles["n1"] = &NodeProfile{
						AgentUpdate:      &AgentUpdateInstruction{ID: "u1", Version: "v2.0.0"},
						AgentUpdateState: agentUpdateStateSucceeded,
					}
				},
				wantSub: "AgentUpdate/state mismatch",
			},
			{
				name: "agent_update_nil_when_pending",
				corrupt: func(s *Store) {
					s.profiles["n1"] = &NodeProfile{
						AgentUpdate:      nil,
						AgentUpdateState: agentUpdateStatePending,
					}
				},
				wantSub: "AgentUpdate/state mismatch",
			},
			{
				name: "renew_interval_without_auto_renew",
				corrupt: func(s *Store) {
					s.profiles["n1"] = &NodeProfile{AutoRenew: false, RenewIntervalSec: 86400}
				},
				wantSub: "RenewIntervalSec",
			},
		}

		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				t.Parallel()
				st := newTestStore(t)
				st.mu.Lock()
				tc.corrupt(st)
				st.mu.Unlock()
				err := checkStoreInvariants(st)
				if err == nil || !strings.Contains(err.Error(), tc.wantSub) {
					t.Fatalf("expected invariant violation containing %q, got %v", tc.wantSub, err)
				}
			})
		}
	})

	t.Run("shrinker_minimizes_40_op_sequence_to_minimal_2_op_bug", func(t *testing.T) {
		t.Parallel()
		ops := make([]int, 40)
		for i := range ops {
			ops[i] = i + 1
		}
		// Hidden bug triggers iff op 7 appears before op 29.
		oracle := func(seq []int) error {
			seen7 := false
			for _, op := range seq {
				if op == 7 {
					seen7 = true
				}
				if op == 29 && seen7 {
					return errors.New("planted bug: 7 before 29")
				}
			}
			return nil
		}
		minSeq, err := shrinkCommandSequence(ops, oracle)
		if err == nil || !slices.Equal(minSeq, []int{7, 29}) {
			t.Fatalf("expected shrunk sequence [7 29] with error, got %v err=%v", minSeq, err)
		}
	})
}

// --- Stateful Model-Based Property Test 1: AlertRule State Machine ---

type alertModelOpKind uint8

const (
	alertOpTick alertModelOpKind = iota
	alertOpSetMetric
	alertOpDeliver
	alertOpToggleAlertEnabled
	alertOpChangeGroup
	alertOpMutateRules
	alertOpDeleteAndRecreateNode
)

type alertModelOp struct {
	kind          alertModelOpKind
	nodeIdx       int
	advanceSec    int64
	nodeOnline    [3]bool
	cpu           float64
	memPct        float64
	memUnknown    bool
	deliveryMode  int // 0=allOK, 1=partialChA, 2=allFail, 3=staleEventID
	alertEnabled  bool
	groupIdx      int
	rulePresetIdx int
}

func (op alertModelOp) String() string {
	switch op.kind {
	case alertOpTick:
		return fmt.Sprintf("Tick(+%ds, online=%v)", op.advanceSec, op.nodeOnline)
	case alertOpSetMetric:
		return fmt.Sprintf("SetMetric(n%d, cpu=%.1f, mem=%.1f, memUnk=%v)", op.nodeIdx+1, op.cpu, op.memPct, op.memUnknown)
	case alertOpDeliver:
		return fmt.Sprintf("Deliver(mode=%d)", op.deliveryMode)
	case alertOpToggleAlertEnabled:
		return fmt.Sprintf("ToggleAlert(n%d, enabled=%v)", op.nodeIdx+1, op.alertEnabled)
	case alertOpChangeGroup:
		return fmt.Sprintf("ChangeGroup(n%d, grp=%d)", op.nodeIdx+1, op.groupIdx)
	case alertOpMutateRules:
		return fmt.Sprintf("MutateRules(preset=%d)", op.rulePresetIdx)
	case alertOpDeleteAndRecreateNode:
		return fmt.Sprintf("DeleteRecreate(n%d)", op.nodeIdx+1)
	default:
		return fmt.Sprintf("Op(%d)", op.kind)
	}
}

type refObservedEvent struct {
	RuleID                  string
	Kind                    ruleNoticeKind
	NodeID                  string
	Retry                   bool
	ValueUnknown            bool
	RecoverySnapshotMissing bool
}

type refRuleState struct {
	state               string
	firingSince         time.Time
	lastNotifiedAt      time.Time
	nextRepeatAt        time.Time
	nextRetryAt         time.Time
	retryCount          int
	eventSeq            int
	firingDelivered     bool
	delivered           map[string]bool
	hasRecoverySnapshot bool
}

type refPendingEvent struct {
	ruleID   string
	kind     ruleNoticeKind
	nodeID   string
	eventSeq int
	channels []string
}

type refAlertModel struct {
	offlineThreshold time.Duration
	rules            []AlertRule
	channels         []string
	nodes            map[string]NodeState
	profiles         map[string]*NodeProfile
	states           map[ruleSampleKey]refRuleState
	samples          map[ruleSampleKey][]ruleSample
	nextSeq          int
	pendingBatches   []refPendingEvent
}

func newRefAlertModel(offlineSec int64, channels []string, rules []AlertRule) *refAlertModel {
	return &refAlertModel{
		offlineThreshold: time.Duration(offlineSec) * time.Second,
		rules:            cloneAlertRules(rules),
		channels:         slices.Clone(channels),
		nodes:            make(map[string]NodeState),
		profiles:         make(map[string]*NodeProfile),
		states:           make(map[ruleSampleKey]refRuleState),
		samples:          make(map[ruleSampleKey][]ruleSample),
	}
}

func (m *refAlertModel) refAppendSample(sm []ruleSample, at time.Time, violated bool, durationSec int64) []ruleSample {
	if n := len(sm); n > 0 && at.Before(sm[n-1].endAt) {
		sm = sm[:0]
	}
	if n := len(sm); n > 0 && sm[n-1].violated == violated {
		if at.After(sm[n-1].endAt) {
			sm[n-1].endAt = at
		}
	} else {
		sm = append(sm, ruleSample{startAt: at, endAt: at, violated: violated})
	}
	cutoff := at.Add(-(time.Duration(durationSec)*time.Second + 10*time.Second))
	keep := 0
	for keep+1 < len(sm) && sm[keep+1].startAt.Before(cutoff) {
		keep++
	}
	return slices.Clone(sm[keep:])
}

func (m *refAlertModel) refEvalWindow(sm []ruleSample, now time.Time, durationSec int64) ruleSampleWindow {
	if len(sm) == 0 {
		return ruleSampleWindow{}
	}
	if durationSec <= 0 {
		return ruleSampleWindow{ready: true, pending: sm[len(sm)-1].violated}
	}
	win := time.Duration(durationSec) * time.Second
	winStart := now.Add(-win)
	if sm[0].startAt.After(winStart) {
		return ruleSampleWindow{window: win}
	}
	var violated time.Duration
	for i, s := range sm {
		if !s.violated {
			continue
		}
		start := s.startAt
		if start.Before(winStart) {
			start = winStart
		}
		end := now
		if i+1 < len(sm) && sm[i+1].startAt.Before(now) {
			end = sm[i+1].startAt
		}
		if end.After(start) {
			violated += end.Sub(start)
		}
	}
	return ruleSampleWindow{ready: true, window: win, violated: violated}
}

func (m *refAlertModel) refChannelsFor(rule AlertRule) []string {
	if len(rule.ChannelIDs) == 0 {
		return slices.Clone(m.channels)
	}
	var out []string
	for _, ch := range m.channels {
		if slices.Contains(rule.ChannelIDs, ch) {
			out = append(out, ch)
		}
	}
	return out
}

func (m *refAlertModel) pruneStaleStates() {
	active := make(map[string]AlertRule)
	for _, r := range m.rules {
		if r.Enabled && r.Metric != alertMetricOffline {
			active[r.ID] = r
		}
	}
	for k, st := range m.states {
		_, nOK := m.nodes[k.nodeID]
		r, rOK := active[k.ruleID]
		p := m.profiles[k.nodeID]
		if !nOK || !rOK || !isAlertEnabled(p) || !ruleScopeMatches(r.Scope, k.nodeID, p) {
			delete(m.states, k)
		} else if r.Repeat != alertRepeatBackoff && !st.nextRepeatAt.IsZero() {
			st.nextRepeatAt = time.Time{}
			m.states[k] = st
		}
	}
}

func (m *refAlertModel) collect(now time.Time) []refObservedEvent {
	var out []refObservedEvent
	m.pendingBatches = nil

	activeIDs := make(map[string]struct{})
	nodeIDs := make([]string, 0, len(m.nodes))
	for id := range m.nodes {
		nodeIDs = append(nodeIDs, id)
	}
	slices.Sort(nodeIDs)

	for _, rule := range m.rules {
		if !rule.Enabled || rule.Metric == alertMetricOffline {
			continue
		}
		activeIDs[rule.ID] = struct{}{}
		if !alertRuleMetricTable[rule.Metric].threshold {
			continue
		}
		recoverRatio := max(0.0, min(rule.Ratio/2, 1-rule.Ratio))
		var ruleAlerts, ruleRecs []refObservedEvent

		for _, nodeID := range nodeIDs {
			node := m.nodes[nodeID]
			p := m.profiles[nodeID]
			k := ruleSampleKey{nodeID, rule.ID}
			if !isAlertEnabled(p) || !ruleScopeMatches(rule.Scope, nodeID, p) {
				delete(m.samples, k)
				delete(m.states, k)
				continue
			}
			st, hasState := m.states[k]
			if hasState && st.state == ruleStateOK && !st.nextRetryAt.IsZero() {
				if !rule.NotifyRecover {
					delete(m.states, k)
					hasState, st = false, refRuleState{}
				} else if !now.Before(st.nextRetryAt) {
					ruleRecs = append(ruleRecs, refObservedEvent{
						RuleID: rule.ID, Kind: ruleNoticeRecovery, NodeID: nodeID, Retry: true,
						RecoverySnapshotMissing: !st.hasRecoverySnapshot,
					})
					m.pendingBatches = append(m.pendingBatches, refPendingEvent{
						ruleID: rule.ID, kind: ruleNoticeRecovery, nodeID: nodeID, eventSeq: st.eventSeq, channels: m.refChannelsFor(rule),
					})
					st.nextRetryAt = time.Time{}
					m.states[k] = st
					continue
				}
			}

			offline := !node.LastSeen.After(now.Add(-m.offlineThreshold))
			val, known := sfAlertMetricValue(rule.Metric, rule.ProbeName, node.Stats)
			var win ruleSampleWindow
			if offline {
				delete(m.samples, k)
			} else if known {
				sm := m.samples[k]
				if rule.DurationSec > 0 && len(sm) > 0 && now.Sub(sm[len(sm)-1].endAt) > time.Duration(rule.DurationSec)*time.Second {
					sm = nil
				}
				sm = m.refAppendSample(sm, now, sfAlertViolated(rule, val), rule.DurationSec)
				m.samples[k] = sm
				win = m.refEvalWindow(sm, now, rule.DurationSec)
			}

			firing := win.ready && win.exceeds(rule.Ratio)
			isFiring := hasState && st.state == ruleStateFiring
			if !isFiring && !firing {
				continue
			}
			recovered := win.ready && !win.exceeds(recoverRatio)
			if isFiring && !recovered {
				if rule.Repeat != alertRepeatBackoff && !st.nextRepeatAt.IsZero() {
					st.nextRepeatAt = time.Time{}
					m.states[k] = st
				}
				if !st.nextRetryAt.IsZero() && !now.Before(st.nextRetryAt) {
					ruleAlerts = append(ruleAlerts, refObservedEvent{
						RuleID: rule.ID, Kind: ruleNoticeAlert, NodeID: nodeID, Retry: true, ValueUnknown: offline || !known,
					})
					m.pendingBatches = append(m.pendingBatches, refPendingEvent{
						ruleID: rule.ID, kind: ruleNoticeAlert, nodeID: nodeID, eventSeq: st.eventSeq, channels: m.refChannelsFor(rule),
					})
					st.nextRetryAt = time.Time{}
					m.states[k] = st
				} else if !offline && known && win.ready && rule.Repeat == alertRepeatBackoff && !st.nextRepeatAt.IsZero() && !now.Before(st.nextRepeatAt) {
					step := st.nextRepeatAt.Sub(st.lastNotifiedAt)
					if step <= 0 {
						step = 15 * time.Minute
					}
					m.nextSeq++
					ruleAlerts = append(ruleAlerts, refObservedEvent{
						RuleID: rule.ID, Kind: ruleNoticeAlert, NodeID: nodeID,
					})
					m.pendingBatches = append(m.pendingBatches, refPendingEvent{
						ruleID: rule.ID, kind: ruleNoticeAlert, nodeID: nodeID, eventSeq: m.nextSeq, channels: m.refChannelsFor(rule),
					})
					st.eventSeq, st.delivered, st.retryCount = m.nextSeq, nil, 0
					st.nextRetryAt, st.lastNotifiedAt, st.nextRepeatAt = time.Time{}, now, now.Add(min(step*2, 24*time.Hour))
					m.states[k] = st
				}
			}
			if offline || !known || !win.ready {
				continue
			}
			if firing && !isFiring {
				m.nextSeq++
				ruleAlerts = append(ruleAlerts, refObservedEvent{
					RuleID: rule.ID, Kind: ruleNoticeAlert, NodeID: nodeID,
				})
				m.pendingBatches = append(m.pendingBatches, refPendingEvent{
					ruleID: rule.ID, kind: ruleNoticeAlert, nodeID: nodeID, eventSeq: m.nextSeq, channels: m.refChannelsFor(rule),
				})
				var nextRep time.Time
				if rule.Repeat == alertRepeatBackoff {
					nextRep = now.Add(15 * time.Minute)
				}
				m.states[k] = refRuleState{
					state: ruleStateFiring, firingSince: now, lastNotifiedAt: now,
					nextRepeatAt: nextRep, eventSeq: m.nextSeq,
				}
			} else if recovered && isFiring {
				if rule.NotifyRecover && (st.firingDelivered || len(st.delivered) > 0) {
					m.nextSeq++
					ruleRecs = append(ruleRecs, refObservedEvent{
						RuleID: rule.ID, Kind: ruleNoticeRecovery, NodeID: nodeID,
					})
					m.pendingBatches = append(m.pendingBatches, refPendingEvent{
						ruleID: rule.ID, kind: ruleNoticeRecovery, nodeID: nodeID, eventSeq: m.nextSeq, channels: m.refChannelsFor(rule),
					})
					m.states[k] = refRuleState{
						state: ruleStateOK, firingSince: st.firingSince, lastNotifiedAt: st.lastNotifiedAt,
						eventSeq: m.nextSeq, hasRecoverySnapshot: true,
					}
				} else {
					delete(m.states, k)
				}
				delete(m.samples, k)
			}
		}

		slices.SortFunc(ruleAlerts, func(a, b refObservedEvent) int { return cmp.Compare(a.NodeID, b.NodeID) })
		slices.SortFunc(ruleRecs, func(a, b refObservedEvent) int { return cmp.Compare(a.NodeID, b.NodeID) })
		out = append(out, ruleAlerts...)
		out = append(out, ruleRecs...)
	}

	for k := range m.states {
		if _, nOK := m.nodes[k.nodeID]; !nOK {
			delete(m.states, k)
			delete(m.samples, k)
		} else if _, rOK := activeIDs[k.ruleID]; !rOK {
			delete(m.states, k)
			delete(m.samples, k)
		}
	}
	for k := range m.samples {
		if _, nOK := m.nodes[k.nodeID]; !nOK {
			delete(m.samples, k)
		} else if _, rOK := activeIDs[k.ruleID]; !rOK {
			delete(m.samples, k)
		}
	}
	return out
}

func (m *refAlertModel) recordDelivery(now time.Time, ev refPendingEvent, results map[string]bool, stale bool) {
	if stale {
		return
	}
	k := ruleSampleKey{ev.nodeID, ev.ruleID}
	st, ok := m.states[k]
	if !ok || st.eventSeq != ev.eventSeq {
		return
	}
	if len(ev.channels) == 0 && len(results) == 0 {
		if ev.kind == ruleNoticeRecovery {
			delete(m.states, k)
		} else {
			st.retryCount, st.nextRetryAt = 0, time.Time{}
			m.states[k] = st
		}
		return
	}
	allOK := len(results) > 0
	for chID, sent := range results {
		if sent {
			if st.delivered == nil {
				st.delivered = make(map[string]bool)
			}
			st.delivered[chID] = true
			if ev.kind == ruleNoticeAlert {
				st.firingDelivered = true
			}
		}
		allOK = allOK && st.delivered[chID]
	}
	if allOK && ev.kind == ruleNoticeRecovery {
		delete(m.states, k)
	} else {
		if allOK {
			st.retryCount, st.nextRetryAt = 0, time.Time{}
		} else {
			st.retryCount++
			// Because simNow starts >10m ahead of wall clock while alertRetryBackoff <= 5m,
			// any failed delivery's NextRetryAt is guaranteed <= simNow on the next tick.
			st.nextRetryAt = now
		}
		m.states[k] = st
	}
}

func flattenObservedBatches(batches []RuleNoticeBatch) []refObservedEvent {
	var out []refObservedEvent
	for _, b := range batches {
		for _, ev := range b.Events {
			out = append(out, refObservedEvent{
				RuleID:                  ev.RuleID,
				Kind:                    b.Kind,
				NodeID:                  ev.NodeID,
				Retry:                   ev.Retry,
				ValueUnknown:            ev.ValueUnknown,
				RecoverySnapshotMissing: ev.RecoverySnapshotMissing,
			})
		}
	}
	return out
}

func alertModelRulePresets() [][]AlertRule {
	return [][]AlertRule{
		// Preset 0: all threshold rules disabled -> exercises sfRuleEventsFastSkip == true!
		{
			builtinOfflineAlertRule(120),
			{ID: "r_cpu", Name: "CPU", Enabled: false, Metric: alertMetricCPU, Op: alertOpGT, Threshold: 80, DurationSec: 60, Ratio: 0.7, Scope: AlertScope{Mode: alertScopeAll}, NotifyRecover: true, Repeat: alertRepeatOnce},
		},
		// Preset 1: windowed hysteresis + instant memory rule + backoff repeat + scoped include.
		{
			builtinOfflineAlertRule(120),
			{ID: "r_cpu", Name: "CPU", Enabled: true, Metric: alertMetricCPU, Op: alertOpGT, Threshold: 80, DurationSec: 60, Ratio: 0.7, Scope: AlertScope{Mode: alertScopeAll}, NotifyRecover: true, Repeat: alertRepeatBackoff},
			{ID: "r_mem", Name: "MEM", Enabled: true, Metric: alertMetricMemory, Op: alertOpGT, Threshold: 85, DurationSec: 0, Ratio: 0.5, Scope: AlertScope{Mode: alertScopeInclude, Groups: []string{"Prod"}}, NotifyRecover: true, Repeat: alertRepeatOnce, ChannelIDs: []string{"ch-a"}},
		},
		// Preset 2: ratio=1.0 strict window, op=lt, NotifyRecover=false, exclude n3.
		{
			builtinOfflineAlertRule(120),
			{ID: "r_cpu", Name: "CPU Low", Enabled: true, Metric: alertMetricCPU, Op: alertOpLT, Threshold: 20, DurationSec: 30, Ratio: 1.0, Scope: AlertScope{Mode: alertScopeAll, Exclude: []string{"n3"}}, NotifyRecover: false, Repeat: alertRepeatOnce},
			{ID: "r_mem", Name: "MEM", Enabled: true, Metric: alertMetricMemory, Op: alertOpGT, Threshold: 70, DurationSec: 30, Ratio: 0.5, Scope: AlertScope{Mode: alertScopeAll}, NotifyRecover: true, Repeat: alertRepeatBackoff},
		},
		// Preset 3: single fast threshold rule with 0 matching channels (empty ChannelIDs but channels toggled separately / targeted).
		{
			builtinOfflineAlertRule(120),
			{ID: "r_cpu", Name: "CPU", Enabled: true, Metric: alertMetricCPU, Op: alertOpGT, Threshold: 75, DurationSec: 30, Ratio: 0.6, Scope: AlertScope{Mode: alertScopeAll}, NotifyRecover: true, Repeat: alertRepeatOnce},
		},
	}
}

func newFastDbCStore(baseSettings Settings) *Store {
	return &Store{
		nodes:           make(map[string]NodeState),
		profiles:        make(map[string]*NodeProfile),
		settings:        cloneSettings(baseSettings),
		alerted:         make(map[string]AlertedState),
		offlineSessions: make(map[string]OfflineSessionState),
		alertStates:     make(map[string]RuleAlertState),
		ruleSamples:     make(map[ruleSampleKey][]ruleSample),
		loginAttempts:   make(map[string]*loginAttempt),
		configRefresh:   make(map[string]struct{}),
		startedAt:       time.Now().Add(-2 * time.Hour),
	}
}

func runAlertModelTrace(baseSettings Settings, ops []alertModelOp, fastSkipHits, bitmaskHits *int) error {
	st := newFastDbCStore(baseSettings)
	presets := alertModelRulePresets()
	groups := []string{"Prod", "Staging"}
	tree := []GroupNode{{Name: "Prod"}, {Name: "Staging"}}
	channels := []NotifyChannel{
		{ID: "ch-a", Type: notifyChannelTypeSlack, Name: "SlackA", Enabled: true, Secrets: map[string]string{"webhook": "https://hooks.slack.com/services/T1/B1/S1"}},
		{ID: "ch-b", Type: notifyChannelTypeSlack, Name: "SlackB", Enabled: true, Secrets: map[string]string{"webhook": "https://hooks.slack.com/services/T2/B2/S2"}},
	}

	// Start simNow >10m ahead of wall clock so alertRetryBackoff (<=5m) anchored at time.Now()
	// inside RecordRuleDelivery is always deterministically due on the next tick.
	simNow := time.Now().UTC().Truncate(time.Second).Add(12 * time.Minute)
	nodeIDs := []string{"n1", "n2", "n3"}

	st.mu.Lock()
	st.settings.AlertOfflineSec = 120
	st.settings.GroupTree = cloneGroupNodes(tree)
	st.settings.Groups = flattenGroupTree(tree)
	st.settings.NotifyChannels = channels
	st.settings.AlertRules = cloneAlertRules(presets[1])
	for i, id := range nodeIDs {
		g := groups[i%len(groups)]
		st.nodes[id] = NodeState{
			Stats:     metrics.NodeStats{NodeID: id, Hostname: id, CPU: metrics.CPUInfo{UsagePercent: 30}, Memory: metrics.MemInfo{Total: 1 << 30, UsedPercent: 30}},
			LastSeen:  simNow,
			FirstSeen: simNow,
		}
		st.profiles[id] = &NodeProfile{ServerID: "srv-" + id, Alias: id, Group: g, Groups: []string{g}, AlertEnabled: new(true)}
	}
	st.mu.Unlock()

	ref := newRefAlertModel(120, []string{"ch-a", "ch-b"}, presets[1])
	for i, id := range nodeIDs {
		g := groups[i%len(groups)]
		ref.nodes[id] = st.nodes[id]
		ref.profiles[id] = &NodeProfile{ServerID: "srv-" + id, Alias: id, Group: g, Groups: []string{g}, AlertEnabled: new(true)}
	}

	var lastBatches []RuleNoticeBatch

	if err := checkStoreInvariants(st); err != nil {
		return fmt.Errorf("initial invariants: %w", err)
	}

	for step, op := range ops {
		switch op.kind {
		case alertOpTick:
			simNow = simNow.Add(time.Duration(op.advanceSec) * time.Second)
			st.mu.Lock()
			for i, id := range nodeIDs {
				if n, ok := st.nodes[id]; ok && op.nodeOnline[i] {
					n.LastSeen = simNow
					st.nodes[id] = n
					ref.nodes[id] = n
				}
			}
			bitmaskEligible := st.ruleEval.valid && st.ruleEval.samplesSynced &&
				len(st.ruleSamples) == st.ruleEval.expectedSampleCnt &&
				len(st.alertStates) == 0 && len(st.ruleEval.thresholdRules) > 0 && len(st.ruleEval.thresholdRules) <= 64
			st.mu.Unlock()

			// Track whether Store fast paths are active on this tick.
			if st.sfRuleEventsFastSkip(simNow, RuleEvalCadence{}) {
				if fastSkipHits != nil {
					*fastSkipHits++
				}
			} else if bitmaskEligible {
				if bitmaskHits != nil {
					*bitmaskHits++
				}
			}

			gotBatches := st.CollectRuleEvents(simNow, RuleEvalCadence{})
			lastBatches = gotBatches
			gotEvents := flattenObservedBatches(gotBatches)
			wantEvents := ref.collect(simNow)

			if !reflect.DeepEqual(gotEvents, wantEvents) {
				return fmt.Errorf("step %d (%s): CollectRuleEvents mismatch:\n  got =%+v\n  want=%+v", step, op, gotEvents, wantEvents)
			}

		case alertOpSetMetric:
			id := nodeIDs[op.nodeIdx]
			st.mu.Lock()
			if n, ok := st.nodes[id]; ok {
				n.Stats.CPU.UsagePercent = op.cpu
				if op.memUnknown {
					n.Stats.Memory.Total = 0
					n.Stats.Memory.UsedPercent = 0
				} else {
					n.Stats.Memory.Total = 1 << 30
					n.Stats.Memory.UsedPercent = op.memPct
				}
				st.nodes[id] = n
				ref.nodes[id] = n
			}
			st.mu.Unlock()

		case alertOpDeliver:
			if len(lastBatches) > 0 {
				refIdx := 0
				for _, batch := range lastBatches {
					var res map[string]bool
					if len(batch.Channels) > 0 {
						res = make(map[string]bool, len(batch.Channels))
						for i, ch := range batch.Channels {
							switch op.deliveryMode {
							case 0:
								res[ch.ID] = true
							case 1:
								res[ch.ID] = i == 0
							case 2:
								res[ch.ID] = false
							case 3:
								res[ch.ID] = true
							}
						}
					}
					deliverBatch := batch
					stale := op.deliveryMode == 3
					if stale {
						deliverBatch.Events = slices.Clone(batch.Events)
						for i := range deliverBatch.Events {
							deliverBatch.Events[i].EventID = "stale-event-id"
						}
					}
					st.RecordRuleDelivery(deliverBatch, res)
					for range batch.Events {
						if refIdx < len(ref.pendingBatches) {
							ref.recordDelivery(simNow, ref.pendingBatches[refIdx], res, stale)
							refIdx++
						}
					}
				}
				lastBatches = nil
			}

		case alertOpToggleAlertEnabled:
			id := nodeIDs[op.nodeIdx]
			enabled := op.alertEnabled
			if _, ok, err := st.UpdateProfile(id, NodeProfileUpdate{AlertEnabled: &enabled}); err != nil {
				return fmt.Errorf("step %d UpdateProfile(AlertEnabled): %w", step, err)
			} else if ok {
				ref.profiles[id].AlertEnabled = new(enabled)
				if !enabled {
					for k := range ref.states {
						if k.nodeID == id {
							delete(ref.states, k)
						}
					}
					for k := range ref.samples {
						if k.nodeID == id {
							delete(ref.samples, k)
						}
					}
				}
			}

		case alertOpChangeGroup:
			id := nodeIDs[op.nodeIdx]
			g := groups[op.groupIdx%len(groups)]
			gs := []string{g}
			if _, ok, err := st.UpdateProfile(id, NodeProfileUpdate{Groups: &gs}); err != nil {
				return fmt.Errorf("step %d UpdateProfile(Groups): %w", step, err)
			} else if ok {
				ref.profiles[id].Groups = gs
				ref.profiles[id].Group = g
				ref.pruneStaleStates()
			}

		case alertOpMutateRules:
			nextRules := cloneAlertRules(presets[op.rulePresetIdx%len(presets)])
			if _, err := st.UpdateSettings(SettingsUpdate{AlertRules: &nextRules}); err != nil {
				return fmt.Errorf("step %d UpdateSettings(AlertRules): %w", step, err)
			}
			ref.rules = cloneAlertRules(nextRules)
			ref.samples = make(map[ruleSampleKey][]ruleSample)
			ref.pruneStaleStates()

		case alertOpDeleteAndRecreateNode:
			id := nodeIDs[op.nodeIdx]
			if _, err := st.DeleteNode(id); err != nil {
				return fmt.Errorf("step %d DeleteNode(%s): %w", step, id, err)
			}
			delete(ref.nodes, id)
			delete(ref.profiles, id)
			for k := range ref.states {
				if k.nodeID == id {
					delete(ref.states, k)
				}
			}
			for k := range ref.samples {
				if k.nodeID == id {
					delete(ref.samples, k)
				}
			}
			for i := range ref.rules {
				ref.rules[i].Scope.Nodes = slices.DeleteFunc(slices.Clone(ref.rules[i].Scope.Nodes), func(x string) bool { return x == id })
				ref.rules[i].Scope.Exclude = slices.DeleteFunc(slices.Clone(ref.rules[i].Scope.Exclude), func(x string) bool { return x == id })
			}
			if err := checkStoreInvariants(st); err != nil {
				return fmt.Errorf("step %d after DeleteNode(%s): %w", step, id, err)
			}
			// Re-add fresh node so subsequent steps keep exercising full 3-node fleet.
			g := groups[op.nodeIdx%len(groups)]
			freshNode := NodeState{
				Stats:     metrics.NodeStats{NodeID: id, Hostname: id, CPU: metrics.CPUInfo{UsagePercent: 25}, Memory: metrics.MemInfo{Total: 1 << 30, UsedPercent: 25}},
				LastSeen:  simNow,
				FirstSeen: simNow,
			}
			freshProf := &NodeProfile{ServerID: "srv-" + id, Alias: id, Group: g, Groups: []string{g}, AlertEnabled: new(true)}
			st.mu.Lock()
			st.nodes[id] = freshNode
			st.profiles[id] = freshProf
			st.mu.Unlock()
			ref.nodes[id] = freshNode
			ref.profiles[id] = &NodeProfile{ServerID: "srv-" + id, Alias: id, Group: g, Groups: []string{g}, AlertEnabled: new(true)}
		}

		if err := checkStoreInvariants(st); err != nil {
			return fmt.Errorf("step %d (%s) invariant violation: %w", step, op, err)
		}
	}
	return nil
}

func TestModelAlertRuleStateMachine(t *testing.T) {
	t.Parallel()

	baseSettings, err := initSettings(Config{JWTSecret: "test-jwt-secret"})
	if err != nil {
		t.Fatalf("initSettings failed: %v", err)
	}

	advances := []int64{10, 15, 30, 60, 180, 900}
	cpuVals := []float64{5, 15, 30, 79.9, 80.1, 95}
	memVals := []float64{20, 65, 86, 95}

	var fastSkipHits, bitmaskHits int
	for seed := uint64(1); seed <= 60; seed++ {
		rng := rand.New(rand.NewPCG(seed, seed^0x9e3779b97f4a7c15))
		ops := make([]alertModelOp, 45)
		for i := range ops {
			r := rng.IntN(100)
			switch {
			case r < 40:
				ops[i] = alertModelOp{
					kind:       alertOpTick,
					advanceSec: advances[rng.IntN(len(advances))],
					nodeOnline: [3]bool{rng.IntN(10) > 1, rng.IntN(10) > 1, rng.IntN(10) > 2},
				}
			case r < 62:
				ops[i] = alertModelOp{
					kind:       alertOpSetMetric,
					nodeIdx:    rng.IntN(3),
					cpu:        cpuVals[rng.IntN(len(cpuVals))],
					memPct:     memVals[rng.IntN(len(memVals))],
					memUnknown: rng.IntN(5) == 0,
				}
			case r < 78:
				ops[i] = alertModelOp{
					kind:         alertOpDeliver,
					deliveryMode: rng.IntN(4),
				}
			case r < 85:
				ops[i] = alertModelOp{
					kind:         alertOpToggleAlertEnabled,
					nodeIdx:      rng.IntN(3),
					alertEnabled: rng.IntN(2) == 0,
				}
			case r < 91:
				ops[i] = alertModelOp{
					kind:     alertOpChangeGroup,
					nodeIdx:  rng.IntN(3),
					groupIdx: rng.IntN(2),
				}
			case r < 97:
				ops[i] = alertModelOp{
					kind:          alertOpMutateRules,
					rulePresetIdx: rng.IntN(4),
				}
			default:
				ops[i] = alertModelOp{
					kind:    alertOpDeleteAndRecreateNode,
					nodeIdx: rng.IntN(3),
				}
			}
		}

		if err := runAlertModelTrace(baseSettings, ops, &fastSkipHits, &bitmaskHits); err != nil {
			minOps, minErr := shrinkCommandSequence(ops, func(cand []alertModelOp) error {
				return runAlertModelTrace(baseSettings, cand, nil, nil)
			})
			t.Fatalf("AlertRuleStateMachine seed=%d failed (shrunk %d -> %d ops):\n  minimal ops=%v\n  err=%v",
				seed, len(ops), len(minOps), minOps, minErr)
		}
	}

	if fastSkipHits == 0 {
		t.Fatalf("expected sfRuleEventsFastSkip to be actively exercised during model test, hits=0")
	}
	if bitmaskHits == 0 {
		t.Fatalf("expected useBitmask fast path to be actively exercised during model test, hits=0")
	}
}

func TestDbCAlertRuleRetryBackoffWindow(t *testing.T) {
	t.Parallel()

	st := newTestStore(t)
	st.mu.Lock()
	st.settings.NotifyChannels = []NotifyChannel{{ID: "ch1", Type: notifyChannelTypeSlack, Enabled: true}}
	st.settings.AlertRules = []AlertRule{
		builtinOfflineAlertRule(300),
		{ID: "r1", Name: "CPU", Enabled: true, Metric: alertMetricCPU, Op: alertOpGT, Threshold: 80, DurationSec: 0, Ratio: 0.7, Scope: AlertScope{Mode: alertScopeAll}, NotifyRecover: true, Repeat: alertRepeatOnce},
	}
	t0 := time.Now().UTC()
	st.nodes["n1"] = NodeState{Stats: metrics.NodeStats{NodeID: "n1", CPU: metrics.CPUInfo{UsagePercent: 95}}, LastSeen: t0, FirstSeen: t0}
	st.profiles["n1"] = &NodeProfile{ServerID: "srv-1", Alias: "N1", AlertEnabled: new(true)}
	st.mu.Unlock()

	batches := st.CollectRuleEvents(t0, RuleEvalCadence{})
	if len(batches) != 1 {
		t.Fatalf("expected 1 initial batch, got %d", len(batches))
	}
	st.RecordRuleDelivery(batches[0], map[string]bool{"ch1": false})
	assertStoreInvariants(t, st)

	st.mu.RLock()
	nextRetry := st.alertStates[ruleStateKey("n1", "r1")].NextRetryAt
	st.mu.RUnlock()
	if nextRetry.IsZero() {
		t.Fatalf("expected non-zero NextRetryAt after failed delivery")
	}

	// Strictly before NextRetryAt -> must NOT retry.
	before := nextRetry.Add(-500 * time.Millisecond)
	if got := st.CollectRuleEvents(before, RuleEvalCadence{}); len(got) != 0 {
		t.Fatalf("must not emit retry before NextRetryAt, got %+v", got)
	}
	assertStoreInvariants(t, st)

	// At NextRetryAt -> MUST emit retry.
	if got := st.CollectRuleEvents(nextRetry, RuleEvalCadence{}); len(got) != 1 || !got[0].Events[0].Retry {
		t.Fatalf("expected 1 retry batch at NextRetryAt, got %+v", got)
	}
	assertStoreInvariants(t, st)
}

// --- Stateful Model-Based Property Test 2: Agent Update Lease State Machine ---

type updModelOpKind uint8

const (
	updOpQueue updModelOpKind = iota
	updOpDeliver
	updOpReport
	updOpExpireLease
	updOpReconcileStats
	updOpReapStale
	updOpToggleSupported
)

type updModelOp struct {
	kind           updModelOpKind
	version        string
	remoteCapable  bool
	reportState    AgentUpdateState
	wrongID        bool
	wrongVersion   bool
	failPersist    bool
	reconcileMatch bool
	staleAgeSec    int64
	reportAgeSec   int64
	supported      bool
}

func (op updModelOp) String() string {
	switch op.kind {
	case updOpQueue:
		return fmt.Sprintf("Queue(%s)", op.version)
	case updOpDeliver:
		return fmt.Sprintf("Deliver(capable=%v)", op.remoteCapable)
	case updOpReport:
		return fmt.Sprintf("Report(state=%q, wrongID=%v, wrongVer=%v, failPersist=%v)", op.reportState, op.wrongID, op.wrongVersion, op.failPersist)
	case updOpExpireLease:
		return "ExpireLease"
	case updOpReconcileStats:
		return fmt.Sprintf("ReconcileStats(match=%v)", op.reconcileMatch)
	case updOpReapStale:
		return fmt.Sprintf("ReapStale(age=%ds, repAge=%ds)", op.staleAgeSec, op.reportAgeSec)
	case updOpToggleSupported:
		return fmt.Sprintf("ToggleSupported(%v)", op.supported)
	default:
		return fmt.Sprintf("UpdOp(%d)", op.kind)
	}
}

type refUpdateState struct {
	active        bool
	id            string
	version       string
	state         AgentUpdateState // "", pending, updating, restarting, succeeded, failed
	leaseActive   bool
	configRefresh bool
	supported     bool
}

func runAgentUpdateModelTrace(t *testing.T, baseSettings Settings, ops []updModelOp) error {
	const nodeID = "agent-node-1"
	st := newFastDbCStore(baseSettings)
	st.dataPath = filepath.Join(t.TempDir(), stateDBFileName)
	var persistFail bool
	st.persistSaveHook = func(string, PersistedData) error {
		if persistFail {
			return errors.New("simulated persist failure")
		}
		return nil
	}

	now := time.Now()
	st.mu.Lock()
	st.nodes[nodeID] = NodeState{
		Stats: metrics.NodeStats{
			NodeID:            nodeID,
			Hostname:          "agent-1",
			AgentVersion:      "v1.0.0",
			AgentRemoteUpdate: true,
		},
		LastSeen:  now,
		FirstSeen: now,
	}
	st.profiles[nodeID] = &NodeProfile{ServerID: "srv-a1", Alias: "Agent-1", AlertEnabled: new(true)}
	st.mu.Unlock()

	ref := refUpdateState{supported: true}
	taskSeq := 0

	assertMatchesRef := func(step int, op updModelOp) error {
		st.mu.RLock()
		p := st.profiles[nodeID]
		gotActive := p.AgentUpdate != nil
		gotState := p.AgentUpdateState
		gotRefresh := scHas(st.configRefresh, nodeID)
		gotLease := p.AgentUpdateLeaseUntil > time.Now().Unix()
		var gotID, gotVer string
		if p.AgentUpdate != nil {
			gotID, gotVer = p.AgentUpdate.ID, p.AgentUpdate.Version
		}
		st.mu.RUnlock()

		if gotActive != ref.active || gotState != ref.state || gotRefresh != ref.configRefresh {
			return fmt.Errorf("step %d (%s): state mismatch got=(active=%v state=%q refresh=%v) want=(active=%v state=%q refresh=%v)",
				step, op, gotActive, gotState, gotRefresh, ref.active, ref.state, ref.configRefresh)
		}
		if ref.active && (gotID != ref.id || gotVer != ref.version) {
			return fmt.Errorf("step %d (%s): active instruction mismatch got=(%q,%q) want=(%q,%q)", step, op, gotID, gotVer, ref.id, ref.version)
		}
		if ref.active && gotLease != ref.leaseActive {
			return fmt.Errorf("step %d (%s): lease active mismatch got=%v want=%v", step, op, gotLease, ref.leaseActive)
		}
		return checkStoreInvariants(st)
	}

	if err := assertMatchesRef(-1, updModelOp{}); err != nil {
		return err
	}

	for step, op := range ops {
		switch op.kind {
		case updOpQueue:
			taskSeq++
			instID := fmt.Sprintf("upd-%d", taskSeq)
			_, status, err := st.QueueAgentUpdate(nodeID, AgentUpdateInstruction{
				ID:          instID,
				Version:     op.version,
				DownloadURL: "https://github.com/example/release/download/agent",
			})
			if err != nil {
				return fmt.Errorf("step %d QueueAgentUpdate unexpected err: %w", step, err)
			}
			if ref.active {
				if status != agentUpdateQueueActive {
					return fmt.Errorf("step %d expected agentUpdateQueueActive, got %q", step, status)
				}
			} else {
				if status != agentUpdateQueueQueued {
					return fmt.Errorf("step %d expected agentUpdateQueueQueued, got %q", step, status)
				}
				ref.active = true
				ref.id = instID
				ref.version = op.version
				ref.state = agentUpdateStatePending
				ref.leaseActive = false
				ref.configRefresh = true
			}

		case updOpDeliver:
			cfg, leaseUpdated := st.DeliverAgentConfig(nodeID, op.remoteCapable)
			wantDispatched := op.remoteCapable && ref.supported && ref.active && !ref.leaseActive
			if (cfg.Update != nil) != wantDispatched || leaseUpdated != wantDispatched {
				return fmt.Errorf("step %d DeliverAgentConfig(%v): got=(hasUpd=%v leaseUpd=%v) want=%v",
					step, op.remoteCapable, cfg.Update != nil, leaseUpdated, wantDispatched)
			}
			ref.configRefresh = false
			if wantDispatched {
				ref.state = agentUpdateStatePending
				ref.leaseActive = true
			}

		case updOpReport:
			repID := ref.id
			if op.wrongID {
				repID = "wrong-task-id"
			}
			repVer := ref.version
			if op.wrongVersion {
				repVer = "v9.9.9"
			}
			persistFail = op.failPersist
			applied, err := st.applyAgentUpdateReportNodeLocked(nodeID, AgentUpdateReport{
				ID:      repID,
				Version: repVer,
				State:   op.reportState,
				Message: "report-" + string(op.reportState),
			})
			persistFail = false

			normState, validState := normalizeAgentUpdateReportState(op.reportState)
			match := ref.active && repID != "" && repID == ref.id && updater.VersionsEqual(repVer, ref.version)
			allowed := isAgentUpdateTerminalState(normState) ||
				(ref.state == "" || ref.state == agentUpdateStatePending) && normState == agentUpdateStateUpdating ||
				ref.state == agentUpdateStateUpdating && (normState == agentUpdateStateUpdating || normState == agentUpdateStateRestarting) ||
				ref.state == agentUpdateStateRestarting && normState == agentUpdateStateRestarting
			wantApplied := validState && match && allowed

			if applied != wantApplied {
				return fmt.Errorf("step %d Report(%s): got applied=%v want=%v (err=%w)", step, op, applied, wantApplied, err)
			}
			if wantApplied && op.failPersist {
				if err == nil {
					return fmt.Errorf("step %d Report with failPersist=true expected error, got nil", step)
				}
				// Persist error MUST atomically roll back profile state (ref stays unchanged!).
			} else if wantApplied {
				if err != nil {
					return fmt.Errorf("step %d Report unexpected err: %w", step, err)
				}
				ref.state = normState
				if isAgentUpdateTerminalState(normState) {
					ref.active = false
					ref.id = ""
					ref.version = ""
					ref.leaseActive = false
				} else {
					ref.leaseActive = true
				}
			}

		case updOpExpireLease:
			if ref.active {
				st.mu.Lock()
				st.profiles[nodeID].AgentUpdateLeaseUntil = time.Now().Add(-5 * time.Second).Unix()
				st.mu.Unlock()
				ref.leaseActive = false
			}

		case updOpReconcileStats:
			ver := "v1.0.0"
			if op.reconcileMatch && ref.active {
				ver = ref.version
			}
			st.mu.RLock()
			sup := ref.supported
			st.mu.RUnlock()
			reconciled, _, err := st.updateNodeStats(metrics.NodeStats{
				NodeID:            nodeID,
				Hostname:          "agent-1",
				AgentVersion:      ver,
				AgentRemoteUpdate: sup,
			})
			if err != nil {
				return fmt.Errorf("step %d updateNodeStats err: %w", step, err)
			}
			wantReconciled := ref.active && updater.VersionsEqual(ver, ref.version)
			if reconciled != wantReconciled {
				return fmt.Errorf("step %d updateNodeStats reconciled=%v want=%v", step, reconciled, wantReconciled)
			}
			if wantReconciled {
				ref.active = false
				ref.id = ""
				ref.version = ""
				ref.state = agentUpdateStateSucceeded
				ref.leaseActive = false
			}

		case updOpReapStale:
			base := time.Now()
			st.mu.Lock()
			p := st.profiles[nodeID]
			if p.AgentUpdate != nil {
				p.AgentUpdate.RequestedAt = base.Unix() - op.staleAgeSec
				p.AgentUpdateReportedAt = base.Unix() - op.reportAgeSec
			}
			expired := expireStaleAgentUpdateLocked(p, base)
			st.mu.Unlock()
			wantExpired := ref.active && op.staleAgeSec >= int64(agentUpdateDispatchTimeout/time.Second) && (op.staleAgeSec >= agentUpdateHardTimeoutSec || op.reportAgeSec >= agentUpdateReportGraceSec)
			if expired != wantExpired {
				return fmt.Errorf("step %d expireStaleAgentUpdateLocked=%v want=%v (age=%d repAge=%d)", step, expired, wantExpired, op.staleAgeSec, op.reportAgeSec)
			}
			if wantExpired {
				ref.active = false
				ref.id = ""
				ref.version = ""
				ref.state = agentUpdateStateFailed
				ref.leaseActive = false
			}

		case updOpToggleSupported:
			st.mu.Lock()
			n := st.nodes[nodeID]
			n.Stats.AgentRemoteUpdate = op.supported
			st.nodes[nodeID] = n
			st.mu.Unlock()
			ref.supported = op.supported
		}

		if err := assertMatchesRef(step, op); err != nil {
			return err
		}
	}
	return nil
}

func TestModelAgentUpdateLeaseStateMachine(t *testing.T) {
	t.Parallel()

	baseSettings, err := initSettings(Config{JWTSecret: "test-jwt-secret"})
	if err != nil {
		t.Fatalf("initSettings failed: %v", err)
	}

	versions := []string{"v2.0.0", "v2.1.0", "2.2.0"}
	reportStates := []AgentUpdateState{
		agentUpdateStatePending,
		agentUpdateStateUpdating,
		agentUpdateStateRestarting,
		agentUpdateStateSucceeded,
		agentUpdateStateFailed,
		"invalid_state",
	}
	staleAges := []int64{300, 3599, 3600, 4199, 4200, 7200}
	reportAges := []int64{60, 599, 600, 1200}

	for seed := uint64(1); seed <= 60; seed++ {
		rng := rand.New(rand.NewPCG(seed+1000, seed^0x517cc1b727220a95))
		ops := make([]updModelOp, 45)
		for i := range ops {
			r := rng.IntN(100)
			switch {
			case r < 20:
				ops[i] = updModelOp{kind: updOpQueue, version: versions[rng.IntN(len(versions))]}
			case r < 38:
				ops[i] = updModelOp{kind: updOpDeliver, remoteCapable: rng.IntN(4) > 0}
			case r < 68:
				ops[i] = updModelOp{
					kind:         updOpReport,
					reportState:  reportStates[rng.IntN(len(reportStates))],
					wrongID:      rng.IntN(6) == 0,
					wrongVersion: rng.IntN(6) == 0,
					failPersist:  rng.IntN(5) == 0,
				}
			case r < 78:
				ops[i] = updModelOp{kind: updOpExpireLease}
			case r < 86:
				ops[i] = updModelOp{kind: updOpReconcileStats, reconcileMatch: rng.IntN(2) == 0}
			case r < 95:
				ops[i] = updModelOp{
					kind:         updOpReapStale,
					staleAgeSec:  staleAges[rng.IntN(len(staleAges))],
					reportAgeSec: reportAges[rng.IntN(len(reportAges))],
				}
			default:
				ops[i] = updModelOp{kind: updOpToggleSupported, supported: rng.IntN(4) > 0}
			}
		}

		if err := runAgentUpdateModelTrace(t, baseSettings, ops); err != nil {
			minOps, minErr := shrinkCommandSequence(ops, func(cand []updModelOp) error {
				return runAgentUpdateModelTrace(t, baseSettings, cand)
			})
			t.Fatalf("AgentUpdateLeaseStateMachine seed=%d failed (shrunk %d -> %d ops):\n  minimal ops=%v\n  err=%v",
				seed, len(ops), len(minOps), minOps, minErr)
		}
	}
}
