package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"math"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"vitals/internal/metrics"
)

func TestTelegramParseAIAlertToggleEdgeCases(t *testing.T) {
	t.Parallel()

	now := time.Now()
	st := newTestStore(t)
	st.mu.Lock()
	st.nodes["n-web"] = NodeState{
		Stats:    metrics.NodeStats{NodeID: "n-web", NodeName: "web", Hostname: "web.internal"},
		LastSeen: now,
	}
	st.profiles["n-web"] = &NodeProfile{ServerID: "s1", Alias: "web", AlertEnabled: new(true)}

	st.nodes["n-web-2"] = NodeState{
		Stats:    metrics.NodeStats{NodeID: "n-web-2", NodeName: "web-2", Hostname: "web2.internal"},
		LastSeen: now,
	}
	st.profiles["n-web-2"] = &NodeProfile{ServerID: "s10", Alias: "web-2", AlertEnabled: new(true)}

	st.nodes["n-db"] = NodeState{
		Stats:    metrics.NodeStats{NodeID: "n-db", NodeName: "db-primary", Hostname: "db1.internal"},
		LastSeen: now,
	}
	st.profiles["n-db"] = &NodeProfile{ServerID: "srv-db-99", Alias: "核心数据库", AlertEnabled: new(true)}

	st.nodes["n-unnamed"] = NodeState{
		Stats:    metrics.NodeStats{NodeID: "n-unnamed"},
		LastSeen: now,
	}
	st.profiles["n-unnamed"] = &NodeProfile{ServerID: "srv-empty", AlertEnabled: new(true)}
	st.mu.Unlock()

	cases := []struct {
		name        string
		query       string
		wantEnabled bool
		wantID      string
		wantOK      bool
	}{
		{name: "exact_server_id_enable", query: "开启告警 srv-db-99", wantEnabled: true, wantID: "srv-db-99", wantOK: true},
		{name: "exact_server_id_open_alias_verb", query: "请打开告警 srv-db-99", wantEnabled: true, wantID: "srv-db-99", wantOK: true},
		{name: "exact_server_id_activate_verb", query: "启用告警 srv-db-99", wantEnabled: true, wantID: "srv-db-99", wantOK: true},
		{name: "exact_server_id_restore_verb", query: "恢复告警 srv-db-99", wantEnabled: true, wantID: "srv-db-99", wantOK: true},
		{name: "exact_server_id_short_enable", query: "帮我开告警 srv-db-99", wantEnabled: true, wantID: "srv-db-99", wantOK: true},
		{name: "exact_server_id_disable", query: "关闭告警 srv-db-99", wantEnabled: false, wantID: "srv-db-99", wantOK: true},
		{name: "exact_server_id_ban_verb", query: "禁用告警 srv-db-99", wantEnabled: false, wantID: "srv-db-99", wantOK: true},
		{name: "exact_server_id_stop_verb", query: "停用告警 srv-db-99", wantEnabled: false, wantID: "srv-db-99", wantOK: true},
		{name: "exact_server_id_colloquial_off", query: "把 srv-db-99 关掉告警", wantEnabled: false, wantID: "srv-db-99", wantOK: true},
		{name: "exact_server_id_short_off", query: "关告警 srv-db-99", wantEnabled: false, wantID: "srv-db-99", wantOK: true},
		{name: "exact_server_id_shutdown_off", query: "关停告警 srv-db-99", wantEnabled: false, wantID: "srv-db-99", wantOK: true},

		// Display name resolution and substring collision handling.
		{name: "exact_unique_display_name", query: "请关闭告警 核心数据库", wantEnabled: false, wantID: "srv-db-99", wantOK: true},
		{name: "exact_shorter_display_name_web_only", query: "关闭告警 web", wantEnabled: false, wantID: "s1", wantOK: true},
		{name: "display_substring_collision_web_vs_web2_rejected", query: "关闭告警 web-2", wantEnabled: false, wantID: "", wantOK: false},
		{name: "server_id_prefix_collision_s1_vs_s10_rejected", query: "关闭告警 s10", wantEnabled: false, wantID: "", wantOK: false},
		{name: "server_id_unique_match_s1", query: "开启告警 s1", wantEnabled: true, wantID: "s1", wantOK: true},

		// Empty, unknown, ambiguous, and unnamed placeholder targets.
		{name: "empty_query", query: "", wantEnabled: false, wantID: "", wantOK: false},
		{name: "whitespace_only", query: "   \t\n  ", wantEnabled: false, wantID: "", wantOK: false},
		{name: "no_action_keyword", query: "查看 srv-db-99 的 CPU 情况", wantEnabled: false, wantID: "", wantOK: false},
		{name: "both_enable_and_disable_ambiguous", query: "srv-db-99 到底是开启告警还是关闭告警", wantEnabled: false, wantID: "", wantOK: false},
		{name: "unknown_target", query: "关闭告警 does-not-exist", wantEnabled: false, wantID: "", wantOK: false},
		{name: "placeholder_unnamed_ignored", query: "关闭告警 未命名节点", wantEnabled: false, wantID: "", wantOK: false},

		// English phrasing does not trigger Chinese keyword shortcut and falls through to AI.
		{name: "english_disable_falls_through_to_ai", query: "disable alerts for web", wantEnabled: false, wantID: "", wantOK: false},
		{name: "english_negation_falls_through_to_ai", query: "don't disable alerts on web", wantEnabled: false, wantID: "", wantOK: false},
		{name: "english_enable_falls_through_to_ai", query: "please enable alert srv-db-99", wantEnabled: false, wantID: "", wantOK: false},

		// Negation edge cases:
		// Mixed negation + enable phrase has both en & dis keywords so en==dis rejects toggle.
		{name: "chinese_negation_with_enable_rejected", query: "不要关闭告警，请保持开启告警 srv-db-99", wantEnabled: false, wantID: "", wantOK: false},
		// Document current substring behavior: bare "不要关闭告警" contains "关闭告警" without negation parsing.
		{name: "chinese_bare_negation_substring_current_behavior", query: "不要关闭告警 srv-db-99", wantEnabled: false, wantID: "srv-db-99", wantOK: true},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			gotEn, gotID, gotOK := parseAIAlertToggle(tc.query, st)
			if gotOK != tc.wantOK || gotEn != tc.wantEnabled || gotID != tc.wantID {
				t.Fatalf("parseAIAlertToggle(%q) = (enabled=%v, id=%q, ok=%v), want (enabled=%v, id=%q, ok=%v)",
					tc.query, gotEn, gotID, gotOK, tc.wantEnabled, tc.wantID, tc.wantOK)
			}
		})
	}
}

func TestTelegramCommandDispatchFormattingAndPersistence(t *testing.T) {
	t.Parallel()

	ctx := context.Background()

	t.Run("empty_store_commands_and_help", func(t *testing.T) {
		t.Parallel()
		st := newTestStore(t)
		if got := sfHandleTelegramCommand(ctx, "   ", st, 1001, 1001); got != "" {
			t.Fatalf("blank command expected empty reply, got %q", got)
		}
		if got := sfHandleTelegramCommand(ctx, "/all", st, 1001, 1001); got != "暂无服务器数据" {
			t.Fatalf("empty /all = %q", got)
		}
		if got := sfHandleTelegramCommand(ctx, "/server", st, 1001, 1001); got != "暂无服务器数据" {
			t.Fatalf("empty /server = %q", got)
		}
		for _, cmd := range []string{"/help", "/start", "/unknown"} {
			if got := sfHandleTelegramCommand(ctx, cmd, st, 1001, 1001); got != sfTelegramHelpText {
				t.Fatalf("%s expected help text, got %q", cmd, got)
			}
		}
		for _, cmd := range []string{"/status", "/alarmson", "/alarmsoff"} {
			if got := sfHandleTelegramCommand(ctx, cmd, st, 1001, 1001); got != "用法: "+cmd+" 服务器ID" {
				t.Fatalf("missing arg for %s got %q", cmd, got)
			}
		}
		if got := sfHandleTelegramCommand(ctx, "/ai", st, 1001, 1001); got != "用法: /ai 你的问题" {
			t.Fatalf("missing arg for /ai got %q", got)
		}
	})

	t.Run("all_server_list_status_and_toggle_persistence", func(t *testing.T) {
		t.Parallel()
		now := time.Now()
		statePath := filepath.Join(t.TempDir(), stateDBFileName)
		st := newTestStore(t)
		st.dataPath = statePath
		st.mu.Lock()
		st.settings.AlertOfflineSec = 60

		// Online node with manual NetSpeedMbps.
		st.nodes["n-online-b"] = NodeState{
			Stats: metrics.NodeStats{
				NodeID:    "n-online-b",
				Hostname:  "tokyo-b.example",
				OS:        "linux",
				Arch:      "amd64",
				UptimeSec: 3665,
				CPU:       metrics.CPUInfo{UsagePercent: 40.0},
				Memory:    metrics.MemInfo{UsedPercent: 50.0, Total: 8 << 30},
				Network: metrics.NetworkIO{
					TxBytesPerSec: 2048,
					RxBytesPerSec: 4096,
					BytesSent:     10 << 20,
					BytesRecv:     20 << 20,
				},
			},
			LastSeen:  now,
			FirstSeen: now.Add(-2 * time.Hour),
		}
		st.profiles["n-online-b"] = &NodeProfile{
			ServerID:     "srv-b",
			Alias:        "Beta-Node",
			NetSpeedMbps: 1000,
			AlertEnabled: new(true),
		}

		// Online node with Stats.NetSpeedMbps fractional (<100).
		st.nodes["n-online-a"] = NodeState{
			Stats: metrics.NodeStats{
				NodeID:       "n-online-a",
				Hostname:     "alpha.example",
				OS:           "darwin",
				Arch:         "arm64",
				NetSpeedMbps: 50.5,
				CPU:          metrics.CPUInfo{UsagePercent: 20.0},
				Memory:       metrics.MemInfo{UsedPercent: 30.0, Total: 4 << 30},
			},
			LastSeen:  now,
			FirstSeen: now.Add(-time.Hour),
		}
		st.profiles["n-online-a"] = &NodeProfile{
			ServerID:     "srv-a",
			Alias:        "Alpha-Node",
			AlertEnabled: new(true),
		}

		// Offline node with Stats.NetSpeedMbps >= 100.
		st.nodes["n-offline"] = NodeState{
			Stats: metrics.NodeStats{
				NodeID:       "n-offline",
				Hostname:     "off.example",
				OS:           "linux",
				Arch:         "arm64",
				NetSpeedMbps: 2500,
			},
			LastSeen:  now.Add(-10 * time.Minute),
			FirstSeen: now.Add(-24 * time.Hour),
		}
		st.profiles["n-offline"] = &NodeProfile{
			ServerID:     "srv-off",
			Alias:        "Offline-Node",
			AlertEnabled: new(true),
		}

		// Waiting registration profile (profile without node heartbeat).
		st.profiles["n-waiting"] = &NodeProfile{
			ServerID:     "srv-wait",
			Alias:        "Pending-Node",
			AlertEnabled: new(true),
		}
		st.mu.Unlock()

		// /all@bot_name strips bot suffix and computes totals + online-only averages.
		allStats := sfHandleTelegramCommand(ctx, "/all@my_vitals_bot", st, 1001, 1001)
		for _, want := range []string{"总数: 4", "在线: 2", "离线: 1", "待接入: 1", "平均CPU: 30.0%", "平均内存: 40.0%"} {
			if !strings.Contains(allStats, want) {
				t.Fatalf("/all missing %q in:\n%s", want, allStats)
			}
		}

		// /server sorts online nodes alphabetically and renders all 3 sections.
		list := sfHandleTelegramCommand(ctx, "/server", st, 1001, 1001)
		for _, want := range []string{"在线服务器：", "• Alpha-Node （srv-a）", "• Beta-Node （srv-b）", "离线服务器：", "• Offline-Node （srv-off）", "待接入（已配置未上报）：", "• Pending-Node （srv-wait）"} {
			if !strings.Contains(list, want) {
				t.Fatalf("/server missing %q in:\n%s", want, list)
			}
		}
		if strings.Index(list, "Alpha-Node") > strings.Index(list, "Beta-Node") {
			t.Fatalf("expected /server to sort Alpha-Node before Beta-Node:\n%s", list)
		}

		// /status for online, fractional bandwidth, offline, waiting, and unknown.
		stOnline := sfHandleTelegramCommand(ctx, "/status srv-b", st, 1001, 1001)
		for _, want := range []string{"ID: srv-b", "名称: Beta-Node", "状态: 在线", "系统: linux / amd64", "CPU: 40.0%", "内存: 50.0%", "带宽: 1000 Mbps", "主机名: tokyo-b.example"} {
			if !strings.Contains(stOnline, want) {
				t.Fatalf("/status srv-b missing %q in:\n%s", want, stOnline)
			}
		}
		if strings.Contains(stOnline, "离线时长:") {
			t.Fatalf("online node must not include 离线时长:\n%s", stOnline)
		}
		if stFrac := sfHandleTelegramCommand(ctx, "/status srv-a", st, 1001, 1001); !strings.Contains(stFrac, "带宽: 50.5 Mbps") {
			t.Fatalf("expected fractional bandwidth 50.5 Mbps, got:\n%s", stFrac)
		}
		stOff := sfHandleTelegramCommand(ctx, "/status srv-off", st, 1001, 1001)
		for _, want := range []string{"状态: 离线", "带宽: 2500 Mbps", "离线时长:"} {
			if !strings.Contains(stOff, want) {
				t.Fatalf("/status srv-off missing %q in:\n%s", want, stOff)
			}
		}
		stWait := sfHandleTelegramCommand(ctx, "/status srv-wait", st, 1001, 1001)
		for _, want := range []string{"状态: 待接入", "带宽: --", "最后上报: --"} {
			if !strings.Contains(stWait, want) {
				t.Fatalf("/status srv-wait missing %q in:\n%s", want, stWait)
			}
		}
		if got := sfHandleTelegramCommand(ctx, "/status srv-missing", st, 1001, 1001); got != "未找到服务器: srv-missing" {
			t.Fatalf("missing /status reply = %q", got)
		}

		// /alarmsoff persists AlertEnabled=false to state.json and formats response.
		offReply := sfHandleTelegramCommand(ctx, "/alarmsoff srv-b", st, 1001, 1001)
		if offReply != "已关闭告警：Beta-Node （srv-b）" {
			t.Fatalf("/alarmsoff reply = %q", offReply)
		}
		persisted, loaded, err := loadPersistedData(statePath)
		if err != nil || !loaded {
			t.Fatalf("loadPersistedData failed: loaded=%v err=%v", loaded, err)
		}
		if p := persisted.Profiles["n-online-b"]; p == nil || p.AlertEnabled == nil || *p.AlertEnabled {
			t.Fatalf("expected AlertEnabled=false persisted to disk, got %+v", p)
		}

		// /alarmson persists AlertEnabled=true to state.json.
		onReply := sfHandleTelegramCommand(ctx, "/alarmson srv-b", st, 1001, 1001)
		if onReply != "已开启告警：Beta-Node （srv-b）" {
			t.Fatalf("/alarmson reply = %q", onReply)
		}
		persisted, loaded, err = loadPersistedData(statePath)
		if err != nil || !loaded {
			t.Fatalf("loadPersistedData failed: loaded=%v err=%v", loaded, err)
		}
		if p := persisted.Profiles["n-online-b"]; p == nil || p.AlertEnabled == nil || !*p.AlertEnabled {
			t.Fatalf("expected AlertEnabled=true persisted to disk, got %+v", p)
		}

		// Unknown server toggle.
		if got := sfToggleAlertForServer(st, "no-such-id", false); got != "未找到服务器: no-such-id" {
			t.Fatalf("unknown toggle reply = %q", got)
		}

		// Persist failure reports disk warning while applying in-memory state.
		st.persistSaveHook = func(string, PersistedData) error { return errors.New("disk full") }
		failReply := sfToggleAlertForServer(st, "srv-b", false)
		if !strings.Contains(failReply, "落盘失败") {
			t.Fatalf("expected persist error message, got %q", failReply)
		}
		st.mu.RLock()
		inMemEnabled := isAlertEnabled(st.profiles["n-online-b"])
		st.mu.RUnlock()
		if inMemEnabled {
			t.Fatalf("expected in-memory AlertEnabled=false even on persist failure")
		}
	})

	t.Run("ai_command_toggle_shortcut_and_rate_limit", func(t *testing.T) {
		t.Parallel()
		var aiCalls atomic.Int32
		mockAI := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			aiCalls.Add(1)
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"choices":[{"finish_reason":"stop","message":{"content":"集群一切正常"}}]}`))
		}))
		defer mockAI.Close()

		st := newTestStore(t)
		st.mu.Lock()
		st.nodes["n1"] = NodeState{Stats: metrics.NodeStats{NodeID: "n1", Hostname: "edge-1"}, LastSeen: time.Now()}
		st.profiles["n1"] = &NodeProfile{ServerID: "srv-edge", Alias: "Edge-1", AlertEnabled: new(true)}
		st.settings.AISettings = AISettings{
			CommandProvider: aiProviderOpenAI,
			OpenAI: AIProviderConfig{
				APIKey:              "sk-test-tg",
				BaseURL:             mockAI.URL,
				Model:               "gpt-4o",
				AllowPrivateBaseURL: true,
			},
		}
		st.mu.Unlock()

		// Toggle shortcut via /ai MUST NOT invoke AI provider or consume AI rate limit.
		if got := sfHandleTelegramCommand(ctx, "/ai 关闭告警 srv-edge", st, 2002, 2002); got != "已关闭告警：Edge-1 （srv-edge）" {
			t.Fatalf("/ai toggle shortcut got %q", got)
		}
		if aiCalls.Load() != 0 {
			t.Fatalf("expected 0 AI HTTP calls for toggle shortcut, got %d", aiCalls.Load())
		}

		// Normal /ai queries succeed up to 3/min, then 4th is rate-limited.
		for i := range 3 {
			got := sfHandleTelegramCommand(ctx, "/ai 集群状态如何", st, 2002, 2002)
			if got != "集群一切正常" {
				t.Fatalf("AI query #%d got %q", i+1, got)
			}
		}
		if got := sfHandleTelegramCommand(ctx, "/ai 第四次查询", st, 2002, 2002); !strings.Contains(got, "过于频繁") {
			t.Fatalf("expected 4th AI query rate-limited, got %q", got)
		}
		if aiCalls.Load() != 3 {
			t.Fatalf("expected exactly 3 AI HTTP calls, got %d", aiCalls.Load())
		}
	})
}

func TestTelegramBotEndToEndAuthAndMockAPIServer(t *testing.T) {
	origWatch := telegramConfigWatchInterval
	telegramConfigWatchInterval = 20 * time.Millisecond
	t.Cleanup(func() { telegramConfigWatchInterval = origWatch })

	const (
		validToken   = "987654321:VALID_MOCK_BOT_TOKEN"
		allowedUID   = int64(5001)
		unauthUID    = int64(9999)
		longNodeName = "Node-Long"
	)

	type sentMsg struct {
		ChatID int64  `json:"chat_id"`
		Text   string `json:"text"`
	}
	var (
		mu             sync.Mutex
		sent           []sentMsg
		menuRegistered atomic.Bool
		polled         atomic.Int32
		repliesReady   = make(chan struct{}, 1)
	)

	mockTG := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case strings.HasSuffix(r.URL.Path, "/setMyCommands"):
			menuRegistered.Store(true)
			_, _ = w.Write([]byte(`{"ok":true}`))
		case strings.HasSuffix(r.URL.Path, "/sendMessage"):
			raw, _ := io.ReadAll(r.Body)
			var msg sentMsg
			_ = json.Unmarshal(raw, &msg)
			mu.Lock()
			sent = append(sent, msg)
			if len(sent) >= 2 {
				select {
				case repliesReady <- struct{}{}:
				default:
				}
			}
			mu.Unlock()
			_, _ = w.Write([]byte(`{"ok":true}`))
		case strings.HasSuffix(r.URL.Path, "/getUpdates"):
			n := polled.Add(1)
			if n == 1 {
				resp := telegramUpdateResponse{
					Ok: true,
					Result: []telegramUpdate{
						// Rejected: unauthorized user.
						{UpdateID: 1, Message: &telegramMessage{Text: "/server", From: &telegramUser{ID: unauthUID}, Chat: &telegramChat{ID: unauthUID, Type: "private"}}},
						// Rejected: mismatched from.ID != chat.ID.
						{UpdateID: 2, Message: &telegramMessage{Text: "/server", From: &telegramUser{ID: allowedUID}, Chat: &telegramChat{ID: unauthUID, Type: "private"}}},
						// Rejected: group chat.
						{UpdateID: 3, Message: &telegramMessage{Text: "/server", From: &telegramUser{ID: allowedUID}, Chat: &telegramChat{ID: allowedUID, Type: "group"}}},
						// Rejected: bot sender.
						{UpdateID: 4, Message: &telegramMessage{Text: "/server", From: &telegramUser{ID: allowedUID, IsBot: true}, Chat: &telegramChat{ID: allowedUID, Type: "private"}}},
						// Rejected: nil chat / nil message.
						{UpdateID: 5, Message: nil},
						{UpdateID: 6, Message: &telegramMessage{Text: "/server", From: &telegramUser{ID: allowedUID}, Chat: nil}},
						// Accepted: authorized private user running /alarmsoff and /status.
						{UpdateID: 7, Message: &telegramMessage{Text: "/alarmsoff srv-tg-1", From: &telegramUser{ID: allowedUID}, Chat: &telegramChat{ID: allowedUID, Type: "private"}}},
						{UpdateID: 8, Message: &telegramMessage{Text: "/status srv-tg-1", From: &telegramUser{ID: allowedUID}, Chat: &telegramChat{ID: allowedUID, Type: "private"}}},
					},
				}
				_ = json.NewEncoder(w).Encode(resp)
				return
			}
			<-r.Context().Done()
		default:
			http.Error(w, "not found", http.StatusNotFound)
		}
	}))
	defer mockTG.Close()

	st := newTestStore(t)
	st.dataPath = filepath.Join(t.TempDir(), stateDBFileName)
	st.mu.Lock()
	st.nodes["n-tg"] = NodeState{
		Stats:    metrics.NodeStats{NodeID: "n-tg", Hostname: "tg-host", OS: "linux", Arch: "amd64"},
		LastSeen: time.Now(),
	}
	st.profiles["n-tg"] = &NodeProfile{ServerID: "srv-tg-1", Alias: longNodeName, AlertEnabled: new(true)}
	st.settings.NotifyChannels = []NotifyChannel{{
		ID:      "tg-main",
		Type:    notifyChannelTypeTelegram,
		Enabled: true,
		Config: map[string]string{
			"chat_ids":      "5001",
			"api_endpoint":  mockTG.URL,
			"allow_private": "true",
		},
		Secrets: map[string]string{"bot_token": validToken},
	}}
	st.mu.Unlock()

	ctx, cancel := context.WithCancel(context.Background())
	done := startTelegramBot(ctx, st)

	select {
	case <-repliesReady:
	case <-time.After(5 * time.Second):
		cancel()
		<-done
		t.Fatalf("timed out waiting for Telegram bot replies")
	}
	cancel()
	<-done

	if !menuRegistered.Load() {
		t.Fatalf("expected setMyCommands to be called")
	}
	mu.Lock()
	gotSent := append([]sentMsg(nil), sent...)
	mu.Unlock()
	if len(gotSent) != 2 {
		t.Fatalf("expected exactly 2 replies (unauthorized updates dropped), got %d: %+v", len(gotSent), gotSent)
	}
	if gotSent[0].ChatID != allowedUID || !strings.Contains(gotSent[0].Text, "已关闭告警：Node-Long （srv-tg-1）") {
		t.Fatalf("unexpected 1st reply: %+v", gotSent[0])
	}
	if gotSent[1].ChatID != allowedUID || !strings.Contains(gotSent[1].Text, "ID: srv-tg-1") {
		t.Fatalf("unexpected 2nd reply: %+v", gotSent[1])
	}
	st.mu.RLock()
	enabled := isAlertEnabled(st.profiles["n-tg"])
	st.mu.RUnlock()
	if enabled {
		t.Fatalf("expected AlertEnabled=false after authorized /alarmsoff")
	}
}

func TestTelegramHelperFormattingAndErrors(t *testing.T) {
	t.Parallel()

	// formatTelegramBytes handles NaN, Inf, negative, zero, and scaling units.
	byteCases := []struct {
		in   float64
		want string
	}{
		{math.NaN(), "0.00 B"},
		{math.Inf(1), "0.00 B"},
		{math.Inf(-1), "0.00 B"},
		{-100, "0.00 B"},
		{0, "0.00 B"},
		{512, "512 B"},
		{1536, "1.50 KB"},
		{15 * 1024, "15.0 KB"},
		{5 * 1024 * 1024, "5.00 MB"},
		{2.5 * 1024 * 1024 * 1024, "2.50 GB"},
	}
	for _, tc := range byteCases {
		if got := formatTelegramBytes(tc.in); got != tc.want {
			t.Fatalf("formatTelegramBytes(%v) = %q, want %q", tc.in, got, tc.want)
		}
	}

	// telegramAPIError permanent classification & unwrap.
	baseErr := errors.New("unauthorized")
	for _, code := range []int{400, 401, 403, 404} {
		e := &telegramAPIError{statusCode: code, err: baseErr}
		if !e.permanent() || !errors.Is(e, baseErr) || e.Error() != "unauthorized" {
			t.Fatalf("status %d expected permanent error wrapping baseErr", code)
		}
	}
	for _, code := range []int{429, 500, 502, 503} {
		if (&telegramAPIError{statusCode: code, err: baseErr}).permanent() {
			t.Fatalf("status %d must not be permanent", code)
		}
	}

	if got := formatTelegramError("   ", "fallback"); got != "fallback" {
		t.Fatalf("formatTelegramError blank = %q", got)
	}
	if got := formatTelegramError("Bad Request", "fallback"); got != "Bad Request" {
		t.Fatalf("formatTelegramError desc = %q", got)
	}
	if got := telegramRequestErrorMessage(nil); got != "" {
		t.Fatalf("nil error message = %q", got)
	}
	if got := telegramRequestErrorMessage(&url.Error{Op: "Get", URL: "https://api.telegram.org/botSECRET/getUpdates", Err: errors.New("eof")}); got != "eof" {
		t.Fatalf("url.Error must strip secret URL and keep inner err, got %q", got)
	}
	if got := telegramRequestErrorMessage(&url.Error{Op: "Post"}); got != "Post" {
		t.Fatalf("url.Error nil inner err got %q", got)
	}

	// validateTelegramToken valid & invalid tokens.
	if err := validateTelegramToken("123456:ABCDEF_valid-token"); err != nil {
		t.Fatalf("expected valid token accepted, got %v", err)
	}
	for _, bad := range []string{"", "short:1", "nocolon123456", ":secret12345", "12345:", "12345:abc\x00def", strings.Repeat("a", 120) + ":123456789"} {
		if err := validateTelegramToken(bad); err == nil {
			t.Fatalf("expected invalid token %q rejected", bad)
		}
	}

	// sfTelegramBotPost handles ok:false response cleanly.
	failSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"ok":false,"description":"chat not found"}`))
	}))
	defer failSrv.Close()
	if err := sfTelegramBotPost(context.Background(), failSrv.Client(), failSrv.URL, "123456:VALID_TOKEN_XYZ", "sendMessage", map[string]any{"chat_id": 1, "text": "hi"}, "消息"); err == nil || !strings.Contains(err.Error(), "chat not found") {
		t.Fatalf("expected ok:false error 'chat not found', got %v", err)
	}
}

func TestTelegramPollClientTimeoutAndTransientErrorTracker(t *testing.T) {
	t.Parallel()

	minPollTimeout := time.Duration(telegramPollTimeoutSec)*time.Second + 25*time.Second
	minHeaderTimeout := time.Duration(telegramPollTimeoutSec)*time.Second + 15*time.Second

	for _, allowPrivate := range []bool{false, true} {
		shortCli, pollCli := newTelegramBotHTTPClients(allowPrivate)
		defer shortCli.CloseIdleConnections()
		defer pollCli.CloseIdleConnections()

		if shortCli.Timeout != telegramShortHTTPTimeout {
			t.Fatalf("allowPrivate=%v shortClient.Timeout=%v, want %v", allowPrivate, shortCli.Timeout, telegramShortHTTPTimeout)
		}
		if pollCli.Timeout < minPollTimeout {
			t.Fatalf("allowPrivate=%v pollClient.Timeout=%v, want >= %v", allowPrivate, pollCli.Timeout, minPollTimeout)
		}
		if allowPrivate {
			tr, ok := pollCli.Transport.(*http.Transport)
			if !ok {
				t.Fatalf("allowPrivate=true expected *http.Transport, got %T", pollCli.Transport)
			}
			if tr.ResponseHeaderTimeout < minHeaderTimeout {
				t.Fatalf("allowPrivate=true ResponseHeaderTimeout=%v, want >= %v", tr.ResponseHeaderTimeout, minHeaderTimeout)
			}
		} else {
			rt, ok := pollCli.Transport.(*proxyAwareRestrictedTransport)
			if !ok {
				t.Fatalf("allowPrivate=false expected *proxyAwareRestrictedTransport, got %T", pollCli.Transport)
			}
			if rt.direct.ResponseHeaderTimeout < minHeaderTimeout || rt.proxied.ResponseHeaderTimeout < minHeaderTimeout {
				t.Fatalf("allowPrivate=false ResponseHeaderTimeout direct=%v proxied=%v, want >= %v",
					rt.direct.ResponseHeaderTimeout, rt.proxied.ResponseHeaderTimeout, minHeaderTimeout)
			}
		}
	}

	transientCases := []error{
		errors.New("telegram 更新发送失败: context deadline exceeded (Client.Timeout exceeded while awaiting headers)"),
		errors.New("telegram 更新发送失败: EOF"),
		errors.New("telegram 更新发送失败: read tcp 1.2.3.4:55555->149.154.167.220:443: read: connection reset by peer"),
		&telegramAPIError{statusCode: http.StatusBadGateway, err: errors.New("telegram 更新响应错误: 502 Bad Gateway")},
		&telegramAPIError{statusCode: http.StatusServiceUnavailable, err: errors.New("telegram 更新响应错误: 503 Service Unavailable")},
		&telegramAPIError{statusCode: http.StatusGatewayTimeout, err: errors.New("telegram 更新响应错误: 504 Gateway Timeout")},
	}
	for _, err := range transientCases {
		if !isTransientTelegramPollError(err) {
			t.Fatalf("expected transient=true for %v", err)
		}
	}

	nonTransientCases := []error{
		&telegramAPIError{statusCode: http.StatusUnauthorized, err: errors.New("telegram 更新响应错误: 401 Unauthorized")},
		&telegramAPIError{statusCode: http.StatusConflict, err: errors.New("telegram 更新响应错误: 409 Conflict")},
		&telegramAPIError{statusCode: http.StatusTooManyRequests, err: errors.New("telegram 更新响应错误: 429 Too Many Requests")},
		errors.New("telegram 更新发送失败: tls: failed to verify certificate: x509: certificate signed by unknown authority"),
		errors.New("telegram 更新发送失败: callback private ip rejected: api.example (127.0.0.1)"),
		errors.New("Conflict: terminated by other getUpdates request"),
	}
	for _, err := range nonTransientCases {
		if isTransientTelegramPollError(err) {
			t.Fatalf("expected transient=false for %v", err)
		}
	}

	// Verify tracker suppresses 1-2 isolated transient blips, logs on 3rd, throttles within cooldown, and logs recovery.
	var tracker telegramPollErrorTracker
	base := time.Date(2026, 12, 16, 10, 0, 0, 0, time.UTC)
	timeoutErr := errors.New("telegram 更新发送失败: context deadline exceeded (Client.Timeout exceeded while awaiting headers)")

	if shouldLog, _, closeIdle := tracker.onFailure(timeoutErr, base); shouldLog || !closeIdle {
		t.Fatalf("1st transient blip: got shouldLog=%v closeIdle=%v, want false, true", shouldLog, closeIdle)
	}
	if shouldLog, _, closeIdle := tracker.onFailure(timeoutErr, base.Add(2*time.Second)); shouldLog || !closeIdle {
		t.Fatalf("2nd transient blip: got shouldLog=%v closeIdle=%v, want false, true", shouldLog, closeIdle)
	}
	// Recover after 2 transient blips -> should NOT emit a spurious recovery log because no error was logged.
	if tracker.onSuccess() {
		t.Fatalf("expected onSuccess=false when no failure was logged")
	}

	// 3 consecutive transient failures -> logs on 3rd.
	for i := 1; i <= 2; i++ {
		if shouldLog, _, _ := tracker.onFailure(timeoutErr, base.Add(time.Duration(i)*time.Second)); shouldLog {
			t.Fatalf("blip #%d should be suppressed", i)
		}
	}
	shouldLog, line, closeIdle := tracker.onFailure(timeoutErr, base.Add(3*time.Second))
	if !shouldLog || !closeIdle || !strings.Contains(line, "连续 3 次") {
		t.Fatalf("3rd transient failure: shouldLog=%v closeIdle=%v line=%q", shouldLog, closeIdle, line)
	}
	// 4th transient failure with a different ephemeral local port inside cooldown -> still throttled.
	diffPortErr := errors.New("telegram 更新发送失败: read tcp 1.2.3.4:55556->149.154.167.220:443: read: connection reset by peer")
	if shouldLog, _, closeIdle := tracker.onFailure(diffPortErr, base.Add(10*time.Second)); shouldLog || !closeIdle {
		t.Fatalf("4th transient failure with different ephemeral port inside cooldown: got shouldLog=%v closeIdle=%v, want false, true", shouldLog, closeIdle)
	}
	// Non-transient 401 occurring inside a transient cooldown must still log immediately.
	authErr := &telegramAPIError{statusCode: http.StatusUnauthorized, err: errors.New("telegram 更新响应错误: 401 Unauthorized")}
	if shouldLog, line, closeIdle := tracker.onFailure(authErr, base.Add(15*time.Second)); !shouldLog || closeIdle || !strings.Contains(line, "Telegram 轮询失败:") {
		t.Fatalf("401 inside transient cooldown: shouldLog=%v closeIdle=%v line=%q", shouldLog, closeIdle, line)
	}
	// Recovery after logged failure -> logs recovery once.
	if !tracker.onSuccess() {
		t.Fatalf("expected onSuccess=true after logged failure")
	}
	if tracker.onSuccess() {
		t.Fatalf("expected second onSuccess=false after reset")
	}

	// Non-transient 401 error logs immediately on 1st failure after clean reset.
	if shouldLog, line, closeIdle := tracker.onFailure(authErr, base.Add(time.Minute)); !shouldLog || closeIdle || !strings.Contains(line, "Telegram 轮询失败:") {
		t.Fatalf("1st 401 failure: shouldLog=%v closeIdle=%v line=%q", shouldLog, closeIdle, line)
	}
}
