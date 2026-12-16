package server

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"math"
	"net/http"
	"net/url"
	"runtime/debug"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	telegramSendConcurrency    = 4
	telegramMessageLimit       = 4000
	telegramPollTimeoutSec     = 10
	telegramShortHTTPTimeout   = 15 * time.Second
	telegramShortHeaderTimeout = 10 * time.Second
	telegramPollHTTPTimeout    = 40 * time.Second
	telegramPollHeaderTimeout  = 30 * time.Second
	telegramTransientLogThresh = 3
	telegramFailureLogCooldown = 5 * time.Minute
	sfTelegramHelpText         = "已启用 Vitals 告警机器人\n可用命令：\n/all 查看所有服务器统计\n/server 查看服务器列表\n/status <服务器ID> 查看服务器状态\n/alarmson <服务器ID> 开启告警\n/alarmsoff <服务器ID> 关闭告警\n/ai <问题> AI 运维查询"
)

var (
	telegramConfigWatchInterval = 250 * time.Millisecond
	sfDefaultTelegramBotClient  = sync.OnceValue(func() *http.Client {
		return sfNewHTTPClient(telegramShortHTTPTimeout, telegramShortHeaderTimeout, false, false, nil)
	})
	sfTelegramMenuCmds = []map[string]string{
		{"command": "all", "description": "查看所有服务器统计"}, {"command": "server", "description": "查看服务器列表"},
		{"command": "status", "description": "查看服务器状态 /status 服务器ID"}, {"command": "alarmson", "description": "开启告警 /alarmson 服务器ID"},
		{"command": "alarmsoff", "description": "关闭告警 /alarmsoff 服务器ID"}, {"command": "ai", "description": "AI 运维 /ai 你的问题"},
		{"command": "help", "description": "查看可用命令"},
	}
)

type telegramUpdateResponse struct {
	Ok          bool             `json:"ok"`
	Result      []telegramUpdate `json:"result"`
	Description string           `json:"description,omitempty"`
}
type telegramSendResponse struct {
	Ok          bool   `json:"ok"`
	Description string `json:"description,omitempty"`
}
type telegramUpdate struct {
	UpdateID int64            `json:"update_id"`
	Message  *telegramMessage `json:"message"`
}
type telegramMessage struct {
	MessageID int64         `json:"message_id"`
	Text      string        `json:"text"`
	From      *telegramUser `json:"from"`
	Chat      *telegramChat `json:"chat"`
}
type telegramUser struct {
	ID       int64  `json:"id"`
	IsBot    bool   `json:"is_bot,omitempty"`
	Username string `json:"username,omitempty"`
}
type telegramChat struct {
	ID   int64  `json:"id"`
	Type string `json:"type,omitempty"`
}
type telegramAPIError struct {
	statusCode int
	retryAfter time.Duration
	err        error
}

func (e *telegramAPIError) Error() string { return e.err.Error() }
func (e *telegramAPIError) Unwrap() error { return e.err }
func (e *telegramAPIError) permanent() bool {
	return e.statusCode == 400 || e.statusCode == 401 || e.statusCode == 403 || e.statusCode == 404
}
func formatTelegramError(description, fallback string) string {
	if strings.TrimSpace(description) == "" {
		return fallback
	}
	return description
}
func isAllowedTelegramUser(allowed map[int64]struct{}, fromID, chatID int64) bool {
	_, ok := allowed[fromID]
	return fromID > 0 && fromID == chatID && ok
}
func telegramRequestErrorMessage(err error) string {
	if err == nil {
		return ""
	}
	var urlErr *url.Error
	if errors.As(err, &urlErr) {
		if urlErr.Err != nil {
			return urlErr.Err.Error()
		}
		if urlErr.Op != "" {
			return urlErr.Op
		}
	}
	return err.Error()
}
func sfTelegramBotIdentityKey(apiEndpoint, token string) string {
	token = strings.TrimSpace(token)
	if token == "" {
		return ""
	}
	ep := scDefaultedTrim(strings.TrimRight(strings.TrimSpace(apiEndpoint), "/"), defaultTelegramAPIEndpoint)
	sum := sha256.Sum256([]byte(ep + "\x00" + token))
	return hex.EncodeToString(sum[:16])
}
func sfTelegramTargetKey(cfg telegramBotConfig) (string, string, map[int64]struct{}, bool) {
	token, userIDs := strings.TrimSpace(cfg.Token), normalizeTelegramUserIDs(cfg.UserIDs)
	if token == "" || len(userIDs) == 0 {
		return "", "", nil, false
	}
	ep, allowed := scDefaultedTrim(strings.TrimRight(strings.TrimSpace(cfg.APIEndpoint), "/"), defaultTelegramAPIEndpoint), make(map[int64]struct{}, len(userIDs))
	for _, id := range userIDs {
		if id > 0 {
			allowed[id] = struct{}{}
		}
	}
	return fmt.Sprintf("%s|%s|%t", ep, token, cfg.AllowPrivate), ep, allowed, true
}
func sfTelegramBotCall(ctx context.Context, client *http.Client, apiEndpoint, token, httpMethod, path string, payload any, label string, out any) error {
	if err := validateTelegramToken(token); err != nil {
		return err
	}
	base := scDefaultedTrim(strings.TrimRight(strings.TrimSpace(apiEndpoint), "/"), defaultTelegramAPIEndpoint)
	if client == nil {
		client = sfDefaultTelegramBotClient()
	}
	return sfTelegramDoJSON(ctx, client.Do, httpMethod, fmt.Sprintf("%s/bot%s/%s", base, token, path), payload, label, out)
}
func sfTelegramBotPost(ctx context.Context, client *http.Client, apiEndpoint, token, method string, payload any, label string) error {
	var res telegramSendResponse
	if err := sfTelegramBotCall(ctx, client, apiEndpoint, token, http.MethodPost, method, payload, label, &res); err != nil {
		return err
	}
	if !res.Ok {
		return errors.New(formatTelegramError(res.Description, "telegram "+label+"失败"))
	}
	return nil
}
func sfTelegramCfgChanged(store *Store, curKey string, curActive bool) bool {
	nk, _, _, na := sfTelegramTargetKey(store.TelegramBotConfig())
	return na != curActive || nk != curKey
}
func newTelegramBotHTTPClients(allowPrivate bool) (shortClient, pollClient *http.Client) {
	return sfNewHTTPClient(telegramShortHTTPTimeout, telegramShortHeaderTimeout, allowPrivate, false, nil),
		sfNewHTTPClient(telegramPollHTTPTimeout, telegramPollHeaderTimeout, allowPrivate, false, nil)
}

func isTransientTelegramPollError(err error) bool {
	if err == nil {
		return false
	}
	var apiErr *telegramAPIError
	if errors.As(err, &apiErr) {
		return apiErr.statusCode == http.StatusBadGateway ||
			apiErr.statusCode == http.StatusServiceUnavailable ||
			apiErr.statusCode == http.StatusGatewayTimeout
	}
	msg := strings.ToLower(err.Error())
	if slices.ContainsFunc([]string{
		"x509:",
		"certificate",
		"callback private",
		"callback host invalid",
		"callback address invalid",
		"telegram token",
		"返回重定向",
	}, func(s string) bool { return strings.Contains(msg, s) }) {
		return false
	}
	return slices.ContainsFunc([]string{
		"deadline exceeded",
		"client.timeout",
		"timeout",
		"awaiting headers",
		"eof",
		"connection reset",
		"broken pipe",
		"server closed idle connection",
		"connection refused",
		"network is unreachable",
		"no route to host",
		"temporary failure",
	}, func(s string) bool { return strings.Contains(msg, s) })
}

type telegramPollErrorTracker struct {
	transientCount      int
	lastNonTransientMsg string
	lastLoggedAt        time.Time
	loggedTransient     bool
	loggedFailure       bool
}

func (t *telegramPollErrorTracker) reset() {
	t.transientCount = 0
	t.lastNonTransientMsg = ""
	t.lastLoggedAt = time.Time{}
	t.loggedTransient = false
	t.loggedFailure = false
}

func (t *telegramPollErrorTracker) onFailure(err error, now time.Time) (shouldLog bool, logLine string, closeIdle bool) {
	if err == nil {
		return false, "", false
	}
	errMsg := err.Error()
	if isTransientTelegramPollError(err) {
		t.transientCount++
		if t.transientCount < telegramTransientLogThresh {
			return false, "", true
		}
		if !t.loggedTransient || !now.Before(t.lastLoggedAt.Add(telegramFailureLogCooldown)) {
			t.loggedTransient, t.loggedFailure, t.lastNonTransientMsg, t.lastLoggedAt = true, true, "", now
			return true, fmt.Sprintf("Telegram 轮询失败 (连续 %d 次): %v", t.transientCount, err), true
		}
		return false, "", true
	}
	t.transientCount = 0
	t.loggedTransient = false
	if !t.loggedFailure || t.lastNonTransientMsg != errMsg || !now.Before(t.lastLoggedAt.Add(telegramFailureLogCooldown)) {
		t.loggedFailure, t.lastNonTransientMsg, t.lastLoggedAt = true, errMsg, now
		return true, fmt.Sprintf("Telegram 轮询失败: %v", err), false
	}
	return false, "", false
}

func (t *telegramPollErrorTracker) onSuccess() bool {
	wasLogged := t.loggedFailure
	t.reset()
	return wasLogged
}

func startTelegramBot(ctx context.Context, store *Store) <-chan struct{} {
	done := make(chan struct{})
	go func() {
		defer close(done)
		defer func() {
			if rec := recover(); rec != nil {
				log.Printf("Telegram 机器人循环 panic 已恢复: %v\n%s", rec, debug.Stack())
			}
		}()
		restricted, pollRestricted := newTelegramBotHTTPClients(false)
		allowPriv, pollAllowPriv := newTelegramBotHTTPClients(true)
		defer restricted.CloseIdleConnections()
		defer pollRestricted.CloseIdleConnections()
		defer allowPriv.CloseIdleConnections()
		defer pollAllowPriv.CloseIdleConnections()
		var (
			offset          int64
			lastProcessedID int64
			lastTarget      string
			lastBotKey      string
			menuPending     bool
			errTracker      telegramPollErrorTracker
		)
		for ctx.Err() == nil {
			stopLoop := false
			scRecover("Telegram 轮询周期", func() {
				botCfg := store.TelegramBotConfig()
				targetKey, apiEndpoint, _, active := sfTelegramTargetKey(botCfg)
				if !active {
					if lastTarget != "" {
						lastTarget, lastBotKey, offset, lastProcessedID, menuPending = "", "", 0, 0, false
						errTracker.reset()
						restricted.CloseIdleConnections()
						pollRestricted.CloseIdleConnections()
						allowPriv.CloseIdleConnections()
						pollAllowPriv.CloseIdleConnections()
					}
					if !sfWaitTelegramPoll(ctx, store, "", false, 2*time.Second) {
						stopLoop = true
					}
					return
				}
				token := strings.TrimSpace(botCfg.Token)
				client, pollClient := restricted, pollRestricted
				if botCfg.AllowPrivate {
					client, pollClient = allowPriv, pollAllowPriv
				}
				if apiEndpoint != defaultTelegramAPIEndpoint {
					if err := sfValidateNotifyBaseURL(apiEndpoint, botCfg.AllowPrivate); err != nil {
						log.Printf("Telegram API 地址无效，跳过轮询: %v", err)
						if !sfWaitTelegramPoll(ctx, store, targetKey, true, 30*time.Second) {
							stopLoop = true
						}
						return
					}
				}
				botKey := sfTelegramBotIdentityKey(apiEndpoint, token)
				if botKey != lastBotKey {
					lastProcessedID = store.telegramBotOffset(botKey)
					if lastProcessedID > 0 {
						offset = lastProcessedID + 1
					} else {
						offset = 0
					}
					lastBotKey = botKey
				}
				if targetKey != lastTarget {
					lastTarget, menuPending = targetKey, true
					errTracker.reset()
				}
				if menuPending {
					if err := sfTelegramBotPost(ctx, client, apiEndpoint, token, "setMyCommands", map[string]any{"commands": sfTelegramMenuCmds}, "菜单"); err != nil {
						log.Printf("Telegram 菜单设置失败，将自动重试: %v", err)
					} else {
						menuPending = false
					}
				}
				updates, cfgChanged, err := sfPollTelegramUpdates(ctx, store, pollClient, apiEndpoint, token, targetKey, offset)
				if err != nil {
					if ctx.Err() != nil {
						stopLoop = true
						return
					}
					if cfgChanged {
						return
					}
					shouldLog, logLine, closeIdle := errTracker.onFailure(err, time.Now())
					if closeIdle {
						pollClient.CloseIdleConnections()
					}
					if shouldLog {
						log.Printf("%s", logLine)
					}
					delay := 2 * time.Second
					var apiErr *telegramAPIError
					if errors.As(err, &apiErr) {
						switch {
						case apiErr.statusCode == 429 && apiErr.retryAfter > 0:
							delay = min(apiErr.retryAfter, time.Minute)
						case apiErr.statusCode == 429:
							delay = 8 * time.Second
						case apiErr.statusCode == http.StatusConflict:
							delay = 15 * time.Second
						case apiErr.permanent():
							delay = 30 * time.Second
						}
					}
					if !sfWaitTelegramPoll(ctx, store, targetKey, true, delay) {
						stopLoop = true
					}
					return
				}
				if errTracker.onSuccess() {
					log.Printf("Telegram 轮询已恢复")
				}
				seenInBatch := make(map[int64]struct{}, len(updates))
				batchStartWatermark := lastProcessedID
				batchMaxID := lastProcessedID
				for _, u := range updates {
					if u.UpdateID <= 0 {
						continue
					}
					if u.UpdateID <= batchStartWatermark {
						if u.UpdateID+1 > offset {
							offset = u.UpdateID + 1
						}
						continue
					}
					if _, dup := seenInBatch[u.UpdateID]; dup {
						continue
					}
					seenInBatch[u.UpdateID] = struct{}{}
					stopBatch := false
					scRecover("Telegram 命令处理", func() {
						fk, _, fAllowed, fa := sfTelegramTargetKey(store.TelegramBotConfig())
						if !fa || fk != targetKey {
							stopBatch = true
							return
						}
						if u.UpdateID+1 > offset {
							offset = u.UpdateID + 1
						}
						if u.UpdateID > batchMaxID {
							batchMaxID = u.UpdateID
						}
						m := u.Message
						if m == nil || m.From == nil || m.Chat == nil || m.From.IsBot || m.Chat.Type != "private" || !isAllowedTelegramUser(fAllowed, m.From.ID, m.Chat.ID) {
							return
						}
						if batchMaxID > lastProcessedID {
							lastProcessedID = batchMaxID
							store.saveTelegramBotOffset(botKey, lastProcessedID)
						}
						reply := sfHandleTelegramCommand(ctx, strings.TrimSpace(m.Text), store, m.From.ID, m.Chat.ID)
						if reply == "" {
							return
						}
						if rk, _, rAllowed, ra := sfTelegramTargetKey(store.TelegramBotConfig()); !ra || rk != targetKey || !isAllowedTelegramUser(rAllowed, m.From.ID, m.Chat.ID) {
							stopBatch = true
							return
						}
						for _, chunk := range splitTelegramMessage(reply, telegramMessageLimit, nil) {
							if err := sfTelegramBotPost(ctx, client, apiEndpoint, token, "sendMessage", map[string]any{"chat_id": m.Chat.ID, "text": chunk}, "消息"); err != nil {
								log.Printf("Telegram 回复失败: %v", err)
								break
							}
						}
					})
					if stopBatch {
						break
					}
				}
				if batchMaxID > lastProcessedID {
					lastProcessedID = batchMaxID
					store.saveTelegramBotOffset(botKey, lastProcessedID)
				}
			})
			if stopLoop {
				return
			}
		}
	}()
	return done
}
func sfPollTelegramUpdates(ctx context.Context, store *Store, client *http.Client, apiEndpoint, token, targetKey string, offset int64) ([]telegramUpdate, bool, error) {
	pollCtx, pollCancel := context.WithCancel(ctx)
	watchDone := make(chan struct{})
	go func() {
		defer close(watchDone)
		defer func() {
			if rec := recover(); rec != nil {
				log.Printf("Telegram 配置监听 panic 已恢复: %v\n%s", rec, debug.Stack())
			}
		}()
		watchInterval := telegramConfigWatchInterval
		if watchInterval <= 0 {
			watchInterval = 250 * time.Millisecond
		}
		t := time.NewTicker(watchInterval)
		defer t.Stop()
		for {
			select {
			case <-pollCtx.Done():
				return
			case <-t.C:
				if sfTelegramCfgChanged(store, targetKey, true) {
					pollCancel()
					return
				}
			}
		}
	}()
	q := url.Values{"timeout": {strconv.Itoa(telegramPollTimeoutSec)}, "allowed_updates": {`["message"]`}}
	if offset > 0 {
		q.Set("offset", strconv.FormatInt(offset, 10))
	}
	var payload telegramUpdateResponse
	err := sfTelegramBotCall(pollCtx, client, apiEndpoint, token, http.MethodGet, "getUpdates?"+q.Encode(), nil, "更新", &payload)
	if err == nil && !payload.Ok {
		err = errors.New(formatTelegramError(payload.Description, "更新返回失败"))
	}
	cfgChanged := pollCtx.Err() != nil && ctx.Err() == nil
	pollCancel()
	<-watchDone
	return payload.Result, cfgChanged, err
}
func sfWaitTelegramPoll(ctx context.Context, store *Store, curKey string, curActive bool, delay time.Duration) bool {
	if delay <= 0 {
		return true
	}
	iv := telegramConfigWatchInterval
	if iv <= 0 {
		iv = 250 * time.Millisecond
	}
	deadline := time.NewTimer(delay)
	var tickCh <-chan time.Time
	defer deadline.Stop()
	if store != nil && iv < delay {
		t := time.NewTicker(iv)
		defer t.Stop()
		tickCh = t.C
	}
	for {
		select {
		case <-ctx.Done():
			return false
		case <-deadline.C:
			return true
		case <-tickCh:
			if sfTelegramCfgChanged(store, curKey, curActive) {
				return true
			}
		}
	}
}
func sendTelegramTest(token string, userIDs []int64, siteTitle string) []string {
	notifier, err := newNotifier(NotifyChannel{
		ID: legacyTelegramChannelID, Type: notifyChannelTypeTelegram, Enabled: true,
		Config: map[string]string{"chat_ids": joinTelegramChatIDs(userIDs)}, Secrets: map[string]string{"bot_token": strings.TrimSpace(token)},
	})
	if err != nil {
		return []string{err.Error()}
	}
	ctx, cancel := context.WithTimeout(context.Background(), notifySendTimeout)
	defer cancel()
	if err := notifier.Send(ctx, NotifyMessage{Text: fmt.Sprintf("【%s】Telegram 告警测试 %s", normalizeSiteTitle(siteTitle), time.Now().Format("2006-01-02 15:04:05"))}); err != nil {
		return []string{err.Error()}
	}
	return nil
}
func sfHandleTelegramCommand(ctx context.Context, command string, store *Store, userID, chatID int64) string {
	parts := strings.Fields(command)
	if len(parts) == 0 {
		return ""
	}
	cmd, _, _ := strings.Cut(parts[0], "@")
	arg := ""
	if len(parts) >= 2 {
		arg = strings.TrimSpace(parts[1])
	}
	switch cmd {
	case "/all":
		return sfBuildTelegramAllStats(store)
	case "/server":
		return sfBuildTelegramServerList(store)
	case "/status", "/alarmson", "/alarmsoff":
		if arg == "" {
			return "用法: " + cmd + " 服务器ID"
		}
		if cmd == "/status" {
			return sfBuildTelegramServerStatus(store, arg)
		}
		return sfToggleAlertForServer(store, arg, cmd == "/alarmson")
	case "/ai":
		query := strings.TrimSpace(strings.Join(parts[1:], " "))
		if query == "" {
			return "用法: /ai 你的问题"
		}
		if enabled, serverID, ok := parseAIAlertToggle(query, store); ok {
			return sfToggleAlertForServer(store, serverID, enabled)
		}
		if !store.allowAgentRate(fmt.Sprintf("telegram-ai:%d:%d", userID, chatID), time.Minute, 3, time.Now(), false) {
			return "AI 查询过于频繁，请稍后再试"
		}
		qctx, cancel := context.WithTimeout(ctx, 18*time.Second)
		defer cancel()
		if answer, err := runAIQuery(qctx, store, query); err != nil {
			return "AI 查询失败: " + err.Error()
		} else {
			return answer
		}
	default:
		return sfTelegramHelpText
	}
}
func sfToggleAlertForServer(store *Store, serverID string, enabled bool) string {
	_, display, ok, err := store.UpdateAlertEnabledByServerID(serverID, enabled)
	if err != nil {
		return "操作已生效但落盘失败，重启后可能回退，请检查服务端磁盘"
	}
	if !ok {
		return "未找到服务器: " + serverID
	}
	action := "已关闭"
	if enabled {
		action = "已开启"
	}
	return fmt.Sprintf("%s告警：%s （%s）", action, scDefaultedTrim(display, serverID), serverID)
}
func parseAIAlertToggle(query string, store *Store) (bool, string, bool) {
	query = strings.TrimSpace(query)
	has := func(words ...string) bool {
		return slices.ContainsFunc(words, func(w string) bool { return strings.Contains(query, w) })
	}
	en := has("开启告警", "打开告警", "启用告警", "恢复告警", "开告警")
	dis := has("关闭告警", "禁用告警", "停用告警", "关掉告警", "关告警", "关停告警")
	if query == "" || en == dis {
		return false, "", false
	}
	nodes := store.AdminSnapshot()
	for _, byDisplay := range []bool{false, true} {
		matched, id := 0, ""
		for _, n := range nodes {
			k := n.ServerID
			if byDisplay {
				k = resolveNodeDisplayName(n)
			}
			if k != "" && (!byDisplay || k != "未命名节点") && n.ServerID != "" && strings.Contains(query, k) {
				matched, id = matched+1, n.ServerID
			}
		}
		if matched == 1 {
			return en, id, true
		}
		if matched > 1 {
			return false, "", false
		}
	}
	return false, "", false
}
func sfBuildTelegramAllStats(store *Store) string {
	nodes := store.AdminSnapshot()
	if len(nodes) == 0 {
		return "暂无服务器数据"
	}
	online, offline, waiting, cpuSum, memSum := 0, 0, 0, 0.0, 0.0
	for _, n := range nodes {
		switch n.Status {
		case "offline":
			offline++
		case nodeStatusWaitingRegistration:
			waiting++
		default:
			online, cpuSum, memSum = online+1, cpuSum+n.Stats.CPU.UsagePercent, memSum+n.Stats.Memory.UsedPercent
		}
	}
	waitingLine := ""
	if waiting > 0 {
		waitingLine = fmt.Sprintf("\n待接入: %d", waiting)
	}
	var avgCPU, avgMem float64
	if online > 0 {
		denom := float64(online)
		avgCPU, avgMem = cpuSum/denom, memSum/denom
	}
	return fmt.Sprintf("服务器统计\n总数: %d\n在线: %d\n离线: %d%s\n平均CPU: %.1f%%\n平均内存: %.1f%%\n统计时间: %s",
		len(nodes), online, offline, waitingLine, avgCPU, avgMem, time.Now().Format("2006-01-02 15:04:05"))
}
func sfBuildTelegramServerList(store *Store) string {
	nodes := store.AdminSnapshot()
	if len(nodes) == 0 {
		return "暂无服务器数据"
	}
	var groups [3][]NodeView
	for _, n := range nodes {
		idx := 0
		switch n.Status {
		case "offline":
			idx = 1
		case nodeStatusWaitingRegistration:
			idx = 2
		}
		groups[idx] = append(groups[idx], n)
	}
	titles, lines := [3]string{"在线服务器：", "离线服务器：", "待接入（已配置未上报）："}, []string{"服务器列表："}
	for i, list := range groups {
		if len(list) == 0 && i == 2 {
			continue
		}
		slices.SortFunc(list, func(a, b NodeView) int { return cmp.Compare(resolveNodeDisplayName(a), resolveNodeDisplayName(b)) })
		if i > 0 {
			lines = append(lines, "\n"+titles[i])
		} else {
			lines = append(lines, titles[i])
		}
		if len(list) == 0 {
			lines = append(lines, "• 无")
		}
		for _, n := range list {
			lines = append(lines, fmt.Sprintf("• %s （%s）", resolveNodeDisplayName(n), n.ServerID))
		}
	}
	return strings.Join(lines, "\n")
}
func sfBuildTelegramServerStatus(store *Store, serverID string) string {
	for _, n := range store.AdminSnapshot() {
		if n.ServerID != serverID {
			continue
		}
		statusLabel := "在线"
		switch n.Status {
		case "offline":
			statusLabel = "离线"
		case nodeStatusWaitingRegistration:
			statusLabel = "待接入"
		}
		fmtTime := func(v int64) string {
			if v <= 0 {
				return "--"
			}
			return time.Unix(v, 0).Format("2006-01-02 15:04:05")
		}
		linkSpeed := "--"
		switch {
		case n.NetSpeedMbps > 0:
			linkSpeed = fmt.Sprintf("%d Mbps", n.NetSpeedMbps)
		case n.Stats.NetSpeedMbps >= 100:
			linkSpeed = fmt.Sprintf("%.0f Mbps", n.Stats.NetSpeedMbps)
		case n.Stats.NetSpeedMbps > 0:
			linkSpeed = fmt.Sprintf("%.1f Mbps", n.Stats.NetSpeedMbps)
		}
		net := n.Stats.Network
		out := fmt.Sprintf("服务器状态\nID: %s\n名称: %s\n状态: %s\n系统: %s / %s\nCPU: %.1f%%\n内存: %.1f%%\n网速: ↑ %s/s / ↓ %s/s\n累计流量: ↑ %s / ↓ %s\n带宽: %s\n运行时长: %s\n最后上报: %s\n首次上线: %s\n主机名: %s",
			n.ServerID, resolveNodeDisplayName(n), statusLabel, n.Stats.OS, n.Stats.Arch, n.Stats.CPU.UsagePercent, n.Stats.Memory.UsedPercent,
			formatTelegramBytes(net.TxBytesPerSec), formatTelegramBytes(net.RxBytesPerSec),
			formatTelegramBytes(float64(net.BytesSent)), formatTelegramBytes(float64(net.BytesRecv)),
			linkSpeed, formatAlertDuration(int64(n.Stats.UptimeSec)), fmtTime(n.LastSeen), fmtTime(n.FirstSeen),
			sfFirstNonEmpty(n.Stats.Hostname, n.Stats.NodeName, n.Stats.NodeID))
		if n.Status == "offline" && n.LastSeen > 0 {
			out += "\n离线时长: " + formatAlertDuration(int64(time.Since(time.Unix(n.LastSeen, 0)).Seconds()))
		}
		return out
	}
	return "未找到服务器: " + serverID
}
func formatTelegramBytes(value float64) string {
	if math.IsNaN(value) || math.IsInf(value, 0) || value < 0 {
		value = 0
	}
	units, i := []string{"B", "KB", "MB", "GB", "TB", "PB", "EB"}, 0
	for value >= 1024 && i < len(units)-1 {
		value, i = value/1024, i+1
	}
	prec := 2
	switch {
	case value >= 100:
		prec = 0
	case value >= 10:
		prec = 1
	}
	return fmt.Sprintf("%.*f %s", prec, value, units[i])
}
func validateTelegramToken(token string) error {
	v := strings.TrimSpace(token)
	id, secret, ok := strings.Cut(v, ":")
	return sfFirstErr(
		sfRuleCheck{v == "", "telegram token 不能为空"},
		sfRuleCheck{len(v) < 10 || len(v) > 128 || !ok || id == "" || secret == "" || strings.ContainsAny(v, " \t\r\n/?#@\\") || strings.ContainsFunc(v, func(r rune) bool { return r < 0x20 || r == 0x7f }), "telegram token 格式不正确"},
	)
}
