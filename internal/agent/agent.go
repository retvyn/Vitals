package agent

import (
	"bytes"
	"cmp"
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"runtime/debug"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"vitals/internal/agentrpc"
	"vitals/internal/cmdutil"
	"vitals/internal/metrics"
	"vitals/internal/netguard"
	"vitals/internal/updater"

	"github.com/google/uuid"
	"github.com/shirou/gopsutil/v4/host"
	"google.golang.org/grpc"
	"google.golang.org/grpc/backoff"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/connectivity"
	"google.golang.org/grpc/credentials"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/keepalive"
	"google.golang.org/grpc/status"
)

const (
	DefaultTestInterval, updateReportTimeout, agentShutdownWait                                                                                                                                               = 5 * time.Second, 10 * time.Second, 15 * time.Second
	DisabledDiskCheckIntervalSec, DailyDiskCheckIntervalSec, WeeklyDiskCheckIntervalSec, MonthlyDiskCheckIntervalSec, DefaultDiskCheckIntervalSec, maxAgentAPIErrorBodyBytes                                  = -1, 86400, 604800, 2592000, WeeklyDiskCheckIntervalSec, 4096
	remoteUpdateDuplicateSuppressWindow, remoteUpdateFailureMaxBackoff, agentTokenRegisterMinRetryInterval, agentTokenRegisterRetryInterval, agentConfigRecoveryRetryCooldown, repeatedErrorLogInterval       = 2 * time.Minute, time.Hour, 2 * time.Second, 30 * time.Second, 10 * time.Second, 5 * time.Minute
	maxUpdateHistoryEntries                                                                                                                                                                                   = 64
	defaultGRPCFallbackBackoff, maxGRPCFallbackBackoff, defaultGRPCDialTimeout, defaultGRPCCallTimeout                                                                                                        = 30 * time.Second, 10 * time.Minute, 4 * time.Second, 4 * time.Second
	grpcCodecProbing, grpcCodecBin, grpcCodecGob                                                                                                                                                        uint8 = 0, 1, 2
	runtimeAgentTokenEnv, maxNodeIDBytes                                                                                                                                                                      = "VITALS_AGENT_RUNTIME_TOKEN", 128
	defaultTCPPort, pingSampleCount, maxNetTestWorkers, maxProbeCandidates, icmpTimeout, tcpTimeout, publicProbeLookupTimeout                                                                                 = 80, 3, 16, 4, 8 * time.Second, 3 * time.Second, 2 * time.Second
)

type updateReporter func(context.Context, string, string, string, string) error
type Config struct {
	ServerURL, NodeID, NodeName, AgentToken, AgentVersion, HostRoot string
	Interval                                                        time.Duration
	NetIfaces                                                       []string
	DisableUpdate, AllowPrivateRemoteTests                          bool
}
type RemoteConfig struct {
	AgentToken           string                      `json:"agent_token,omitempty"`
	Tests                []metrics.NetworkTestConfig `json:"tests"`
	TestIntervalSec      int                         `json:"test_interval_sec"`
	DiskCheckIntervalSec int                         `json:"disk_check_interval_sec,omitempty"`
	Update               *RemoteUpdateInstruction    `json:"update,omitempty"`
}
type RemoteUpdateInstruction struct {
	ID          string `json:"id"`
	Version     string `json:"version"`
	DownloadURL string `json:"download_url"`
	ChecksumURL string `json:"checksum_url,omitempty"`
	RequestedAt int64  `json:"requested_at,omitempty"`
}
type runtimeConfig struct {
	mu                          sync.RWMutex
	allowPrivateRem             bool
	tests                       []metrics.NetworkTestConfig
	interval, diskCheckInterval time.Duration
}
type errLog struct {
	key string
	at  time.Time
}
type updateAttemptOutcome uint8

const (
	updateOutcomeNone updateAttemptOutcome = iota
	updateOutcomeCompleted
	updateOutcomeRetryableFailure
)

type updateAttemptRecord struct {
	outcome         updateAttemptOutcome
	fails           int
	updatedAt       time.Time
	seq             uint64
	nextRetryAt     time.Time
	terminalState   string
	terminalVersion string
}

type agentRunner struct {
	cfg                                                                                                                              Config
	transport                                                                                                                        agentControlPlane
	collector                                                                                                                        *metrics.Collector
	runtimeCfg                                                                                                                       *runtimeConfig
	testCache                                                                                                                        map[string]cachedTest
	staticAcked, probeRunning, probeDirty, diskDetailsRunning, diskDetailsDirty, configSyncNeeded, remoteConfigLoaded, updateCapable bool
	updRunning                                                                                                                       bool
	probeMu, diskDetailsMu, errMu, updMu, tokenMu, registerMu                                                                        sync.Mutex
	probeWG, diskWG, updateWG                                                                                                        sync.WaitGroup
	probeLastConfigSig, agentToken, deployMode                                                                                       string
	probeLastInterval, registerBackoff                                                                                               time.Duration
	probeNextDue, diskDetailsLastAt, nextRegisterAttempt, nextConfigSyncRetry                                                        time.Time
	probeSnapshot                                                                                                                    []metrics.NetworkTestResult
	diskDetailsSnapshot                                                                                                              []metrics.DiskDevice
	probeSeq, diskDetailsSeq, updSeq                                                                                                 uint64
	diskDetailsUpdatedAt                                                                                                             int64
	updHistory                                                                                                                       map[string]updateAttemptRecord
	diskCancel                                                                                                                       context.CancelFunc
	collectDiskDetails                                                                                                               func(context.Context) ([]metrics.DiskDevice, string)
	errState                                                                                                                         map[string]errLog
}

var (
	canSelfUpdate, remoteUpdateNow, newRandomNodeUUID, readNativeHostID = updater.CanAgentSelfUpdate, time.Now, uuid.NewRandom, host.HostID
	cleanupDockerBackup, restartSelf, restoreExecutableBackup           = updater.CleanupDockerExecutableBackup, updater.RestartSelf, updater.RestoreExecutableBackup
	tcpRoundTimeout, icmpRoundTimeout                                   = 6 * time.Second, 10 * time.Second
	placeholderFPValues                                                 = []string{"", "none", "n/a", "na", "null", "unknown", "invalid", "uninitialized", "not specified", "not settable", "not present", "not available", "default string", "to be filled by o.e.m.", "to be filled by oem", "system serial number", "system product name", "chassis serial number", "base board serial number", "board serial number", "empty"}
	dnsLabelRegex                                                       = regexp.MustCompile(`^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$`)
	pingLossRegex                                                       = regexp.MustCompile(`(?i)(\d+(?:\.\d+)?)%\s*(?:packet\s+)?loss`)
	pingCountRegexes                                                    = []*regexp.Regexp{regexp.MustCompile(`(\d+)\s+packets transmitted,\s+(\d+)\s+(?:packets\s+)?received`), regexp.MustCompile(`(?is)(?:sent|已发送)\s*=\s*(\d+).*(?:received|已接收)\s*=\s*(\d+)`)}
	pingWindowsAverageRegex                                             = regexp.MustCompile(`(?i)(?:Average|平均)\s*=\s*(\d+(?:\.\d+)?)\s*ms`)
	pingWindowsReplyTimeRegex                                           = regexp.MustCompile(`(?i)([=<])\s*(\d+(?:\.\d+)?)\s*ms`)
	pingUnixAverageRegex                                                = regexp.MustCompile(`=\s*(\d+(?:\.\d+)?)/(\d+(?:\.\d+)?)/(\d+(?:\.\d+)?)`)
	pingReplyTimeRegex                                                  = regexp.MustCompile(`(?i)\btime[=<]\s*(\d+(?:\.\d+)?)\s*ms\b`)
	pingBinsOnce                                                        = sync.OnceValues(func() (string, string) {
		p, _ := exec.LookPath("ping")
		p6, _ := exec.LookPath("ping6")
		if p6 == "" && statOK("/sbin/ping6", false) {
			p6 = "/sbin/ping6"
		}
		return p, p6
	})
	lookupProbeHostIPs probeLookupFunc = func(ctx context.Context, host string) ([]net.IP, error) {
		return net.DefaultResolver.LookupIP(ctx, "ip", host)
	}
	applyBinaryReleaseAsset = func(ctx context.Context, cur, target, dlURL, sumURL string) error {
		return updater.NewClient(updater.DefaultRepo, updater.KindAgent, cur).ApplyReleaseAsset(ctx, target, dlURL, sumURL)
	}
	testTCP = func(ctx context.Context, host string, port int) (*float64, string, string) {
		start := time.Now()
		conn, err := (&net.Dialer{Timeout: tcpTimeout}).DialContext(ctx, "tcp", net.JoinHostPort(host, strconv.Itoa(port)))
		if err != nil {
			var netErr net.Error
			st := "error"
			if errors.As(err, &netErr) && netErr.Timeout() {
				st = "timeout"
			}
			return nil, st, err.Error()
		}
		_ = conn.Close()
		return new(float64(time.Since(start).Nanoseconds()) / 1e6), "ok", ""
	}
	pingHost = func(ctx context.Context, host string) (*float64, float64, string, string) {
		pingPath, ping6Path := pingBinsOnce()
		if err := validateProbeHost(host); err != nil {
			return nil, 100, "error", err.Error()
		}
		if pingPath == "" {
			return nil, 100, "error", "ping 命令不可用"
		}
		ctx, cancel := context.WithTimeout(ctx, icmpTimeout)
		defer cancel()
		targetHost := host
		if (runtime.GOOS == "darwin" || runtime.GOOS == "freebsd") && net.ParseIP(host) == nil {
			lCtx, lCancel := context.WithTimeout(ctx, min(publicProbeLookupTimeout, icmpTimeout/2))
			ips, lErr := lookupProbeHostIPs(lCtx, host)
			lCancel()
			if lErr == nil && len(ips) > 0 {
				targetHost = ips[0].String()
			}
		}
		output, err := newPingCommandForOS(ctx, runtime.GOOS, pingPath, ping6Path, targetHost).CombinedOutput()
		lat, loss, st, parseErr := parsePingOutput(string(output))
		if err != nil {
			parseErr = cmp.Or(parseErr, err.Error())
			if loss == 0 || lat == nil {
				loss = 100.0
			}
			if st == "ok" {
				st = "error"
			}
		}
		if st != "ok" {
			loss = 100
		}
		if errors.Is(ctx.Err(), context.DeadlineExceeded) && st != "ok" {
			st, loss = "timeout", 100
			if len(output) == 0 || parseErr == "" {
				parseErr = ctx.Err().Error()
			}
		}
		if loss >= 100 || st != "ok" {
			lat = nil
		}
		return lat, loss, st, parseErr
	}
)

func clonePtr[T any](p *T) *T {
	if p == nil {
		return nil
	}
	return new(*p)
}
func newRuntimeConfig(cfg Config) *runtimeConfig {
	return &runtimeConfig{interval: DefaultTestInterval, allowPrivateRem: cfg.AllowPrivateRemoteTests, diskCheckInterval: time.Duration(DefaultDiskCheckIntervalSec) * time.Second}
}
func (r *runtimeConfig) Update(remote RemoteConfig) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if remote.TestIntervalSec > 0 {
		r.interval = time.Duration(remote.TestIntervalSec) * time.Second
	} else {
		r.interval = DefaultTestInterval
	}
	diskSec := DefaultDiskCheckIntervalSec
	if slices.Contains([]int{DisabledDiskCheckIntervalSec, DailyDiskCheckIntervalSec, WeeklyDiskCheckIntervalSec, MonthlyDiskCheckIntervalSec}, remote.DiskCheckIntervalSec) {
		diskSec = remote.DiskCheckIntervalSec
	}
	r.diskCheckInterval = time.Duration(diskSec) * time.Second
	r.tests = slices.Clone(remote.Tests)
	if len(r.tests) > 0 && !r.allowPrivateRem {
		for i := range r.tests {
			r.tests[i].PublicOnly = true
		}
	}
}
func (r *runtimeConfig) Snapshot() ([]metrics.NetworkTestConfig, time.Duration) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	return slices.Clone(r.tests), r.interval
}
func (r *runtimeConfig) DiskCheckInterval() time.Duration {
	r.mu.RLock()
	defer r.mu.RUnlock()
	if r.diskCheckInterval < 0 {
		return -time.Second
	}
	if r.diskCheckInterval <= 0 {
		return time.Duration(DefaultDiskCheckIntervalSec) * time.Second
	}
	return r.diskCheckInterval
}
func Run(ctx context.Context, cfg Config) error {
	if cfg.ServerURL == "" {
		return errors.New("server url is required")
	}
	if root := strings.TrimSpace(cfg.HostRoot); root != "" {
		for _, kv := range [3][2]string{{"HOST_PROC", "proc"}, {"HOST_SYS", "sys"}, {"HOST_ETC", "etc"}} {
			if _, ok := os.LookupEnv(kv[0]); !ok && statOK(filepath.Join(root, kv[1]), true) {
				_ = os.Setenv(kv[0], filepath.Join(root, kv[1]))
			}
		}
	}
	runCtx, stopRun := context.WithCancel(ctx)
	defer stopRun()
	updater.SetStopHook(stopRun)
	defer updater.SetStopHook(nil)
	httpTransport := &http.Transport{
		Proxy:               http.ProxyFromEnvironment,
		DialContext:         (&net.Dialer{Timeout: defaultGRPCDialTimeout, KeepAlive: 30 * time.Second, FallbackDelay: 250 * time.Millisecond}).DialContext,
		TLSHandshakeTimeout: defaultGRPCDialTimeout,
		IdleConnTimeout:     90 * time.Second,
	}
	defer httpTransport.CloseIdleConnections()
	transport := newControlPlaneTransportWithOptions(cfg, &http.Client{Timeout: 10 * time.Second, Transport: httpTransport}, grpcTransportOptions{})
	defer transport.Close()
	runner := newAgentRunner(cfg, transport, metrics.NewCollector(cfg.NodeID, cfg.NodeName, cfg.HostRoot, cfg.NetIfaces))
	syncCfg := func() { runRecovered("配置同步", func() { runner.syncRemoteConfig(runCtx) }) }
	collect := func() { runRecovered("采集上报", func() { runner.collectAndReport(runCtx) }) }
	runRecovered("清理容器更新备份", cleanupDockerBackup)
	runRecovered("清理历史更新残留", updater.CleanupStaleWindowsArtifacts)
	runRecovered("节点注册", func() { runner.bootstrapToken(runCtx) })
	syncCfg()
	collect()
	interval := cfg.Interval
	if interval <= 0 {
		interval = time.Second
	}
	ticker, cfgTicker := time.NewTicker(interval), time.NewTicker(30*time.Second)
	defer ticker.Stop()
	defer cfgTicker.Stop()
	for {
		select {
		case <-runCtx.Done():
			waitWG(&runner.probeWG, 5*time.Second)
			waitWG(&runner.diskWG, 5*time.Second)
			waitWG(&runner.updateWG, agentShutdownWait)
			if ctx.Err() == nil {
				return nil
			}
			return ctx.Err()
		case <-ticker.C:
			collect()
		case <-cfgTicker.C:
			syncCfg()
		}
	}
}
func RegisterOnce(ctx context.Context, cfg Config) (string, error) {
	nodeID, bootstrap := strings.TrimSpace(cfg.NodeID), strings.TrimSpace(cfg.AgentToken)
	if nodeID == "" {
		return "", errors.New("缺少节点 ID")
	}
	if bootstrap == "" {
		return "", errors.New("缺少 Agent Token")
	}
	httpTransport := &http.Transport{
		Proxy:               http.ProxyFromEnvironment,
		DialContext:         (&net.Dialer{Timeout: defaultGRPCDialTimeout, KeepAlive: 30 * time.Second, FallbackDelay: 250 * time.Millisecond}).DialContext,
		TLSHandshakeTimeout: defaultGRPCDialTimeout,
		IdleConnTimeout:     30 * time.Second,
	}
	defer httpTransport.CloseIdleConnections()
	transport := newControlPlaneTransportWithOptions(cfg, &http.Client{Timeout: 15 * time.Second, Transport: httpTransport}, grpcTransportOptions{})
	defer transport.Close()
	tok, err := transport.RegisterNodeToken(ctx, nodeID, bootstrap)
	if err != nil {
		return "", err
	}
	if tok = strings.TrimSpace(tok); tok == "" {
		return "", errors.New("服务端未返回节点凭据")
	}
	return tok, nil
}
func statOK(p string, wantDir bool) bool {
	info, err := os.Stat(p)
	return err == nil && (!wantDir || info.IsDir())
}
func waitWG(wg *sync.WaitGroup, d time.Duration) {
	done := make(chan struct{})
	go func() {
		wg.Wait()
		close(done)
	}()
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-done:
	case <-t.C:
	}
}
func runRecovered(label string, fn func()) {
	defer func() {
		if rec := recover(); rec != nil {
			log.Printf("%s panic 已恢复: %v\n%s", label, rec, debug.Stack())
		}
	}()
	fn()
}
func newAgentRunner(cfg Config, transport agentControlPlane, collector *metrics.Collector) *agentRunner {
	tok := cmp.Or(strings.TrimSpace(os.Getenv(runtimeAgentTokenEnv)), strings.TrimSpace(cfg.AgentToken))
	r := &agentRunner{
		cfg:           cfg,
		transport:     transport,
		collector:     collector,
		runtimeCfg:    newRuntimeConfig(cfg),
		testCache:     make(map[string]cachedTest),
		agentToken:    tok,
		deployMode:    string(updater.DetectDeployMode()),
		updateCapable: remoteUpdateCapableForConfig(cfg),
		updHistory:    make(map[string]updateAttemptRecord),
		errState:      make(map[string]errLog),
	}
	if collector != nil {
		r.collectDiskDetails = collector.CollectDiskDetails
	}
	return r
}
func (r *agentRunner) logControlPlaneError(source, errKey string, err error) {
	r.errMu.Lock()
	defer r.errMu.Unlock()
	if st := r.errState[source]; err == nil {
		if st.key != "" {
			log.Printf("%s已恢复", source)
		}
		delete(r.errState, source)
	} else if now := time.Now(); st.key != errKey || !now.Before(st.at.Add(repeatedErrorLogInterval)) {
		log.Printf("%s: %v", source, err)
		r.errState[source] = errLog{errKey, now}
	}
}
func remoteUpdateKey(u RemoteUpdateInstruction) string {
	if id := strings.TrimSpace(u.ID); id != "" {
		return "id:" + id
	}
	return fmt.Sprintf("sig:%s\x00%s\x00%s\x00%d",
		strings.TrimSpace(u.Version),
		strings.TrimSpace(u.DownloadURL),
		strings.TrimSpace(u.ChecksumURL),
		u.RequestedAt,
	)
}
func updateFailureBackoff(fails int) time.Duration {
	shift := min(max(fails-1, 0), 5)
	return min(remoteUpdateDuplicateSuppressWindow<<shift, remoteUpdateFailureMaxBackoff)
}
func (r *agentRunner) pruneUpdateHistoryLocked(keepKey string) {
	for len(r.updHistory) > maxUpdateHistoryEntries {
		var oldestKey string
		var oldestAt time.Time
		var oldestSeq uint64
		for k, rec := range r.updHistory {
			if k == keepKey {
				continue
			}
			if oldestKey == "" || rec.updatedAt.Before(oldestAt) || (rec.updatedAt.Equal(oldestAt) && rec.seq < oldestSeq) {
				oldestKey, oldestAt, oldestSeq = k, rec.updatedAt, rec.seq
			}
		}
		if oldestKey == "" {
			break
		}
		delete(r.updHistory, oldestKey)
	}
}
func (r *agentRunner) bootstrapToken(ctx context.Context) {
	if strings.TrimSpace(os.Getenv(runtimeAgentTokenEnv)) != "" {
		return
	}
	if b := strings.TrimSpace(r.cfg.AgentToken); b != "" && r.currentAgentToken() == b {
		r.registerAgentToken(ctx, "节点注册")
	}
}
func (r *agentRunner) syncRemoteConfig(ctx context.Context) {
	if remote, err := callWithTokenRefresh(r, ctx, func(c context.Context) (RemoteConfig, error) {
		return r.transport.FetchConfig(c, r.cfg.NodeID, r.currentAgentToken())
	}); err != nil {
		r.configSyncNeeded = true
		r.logControlPlaneError("拉取远程配置失败", err.Error(), err)
	} else {
		r.configSyncNeeded, r.nextConfigSyncRetry = false, time.Time{}
		r.logControlPlaneError("拉取远程配置失败", "", nil)
		r.applyRemoteConfig(ctx, remote)
	}
}
func callWithTokenRefresh[T any](r *agentRunner, ctx context.Context, call func(context.Context) (T, error)) (T, error) {
	res, err := call(ctx)
	if err == nil || !hasStatusErr(err, codes.Unauthenticated, http.StatusUnauthorized) || !r.registerAgentToken(ctx, "Agent Token 失效后重新注册") {
		return res, err
	}
	r.staticAcked = false
	r.markDiskDetailsDirtyIfPresent()
	return call(ctx)
}
func (r *agentRunner) registerAgentToken(ctx context.Context, label string) bool {
	bootstrap := strings.TrimSpace(r.cfg.AgentToken)
	if bootstrap == "" {
		return false
	}
	tokenBefore := r.currentAgentToken()
	r.registerMu.Lock()
	defer r.registerMu.Unlock()
	if cur := r.currentAgentToken(); cur != "" && cur != tokenBefore && cur != bootstrap {
		return true
	}
	r.tokenMu.Lock()
	if !r.nextRegisterAttempt.IsZero() && time.Now().Before(r.nextRegisterAttempt) {
		r.tokenMu.Unlock()
		return false
	}
	r.tokenMu.Unlock()
	issued, err := r.transport.RegisterNodeToken(ctx, r.cfg.NodeID, bootstrap)
	if err == nil && strings.TrimSpace(issued) != "" {
		r.tokenMu.Lock()
		r.nextRegisterAttempt, r.registerBackoff = time.Time{}, 0
		r.agentToken = strings.TrimSpace(issued)
		r.tokenMu.Unlock()
		return true
	}
	r.tokenMu.Lock()
	delay := agentTokenRegisterRetryInterval
	if err != nil && !hasStatusErr(err, codes.Unauthenticated, http.StatusUnauthorized) && !hasStatusErr(err, codes.ResourceExhausted, http.StatusTooManyRequests) {
		if r.registerBackoff <= 0 {
			delay = agentTokenRegisterMinRetryInterval
		} else {
			delay = min(r.registerBackoff*2, agentTokenRegisterRetryInterval)
		}
	}
	r.registerBackoff, r.nextRegisterAttempt = delay, time.Now().Add(delay)
	r.tokenMu.Unlock()
	if err != nil && !(strings.TrimSpace(label) == "节点注册" && hasStatusErr(err, codes.Unauthenticated, http.StatusUnauthorized)) {
		log.Printf("%s失败，继续尝试使用当前 Agent Token: %v", cmp.Or(strings.TrimSpace(label), "节点注册"), err)
	}
	return false
}
func (r *agentRunner) applyRemoteConfig(ctx context.Context, remote RemoteConfig) {
	r.remoteConfigLoaded = true
	r.runtimeCfg.Update(remote)
	if r.runtimeCfg.DiskCheckInterval() < 0 {
		r.resetAndCancelDiskDetails()
	}
	if tok := strings.TrimSpace(remote.AgentToken); tok != "" {
		r.updateAgentToken(tok)
	}
	if remote.Update == nil {
		return
	}
	u := *remote.Update
	if strings.TrimSpace(u.Version) == "" {
		return
	}
	now := remoteUpdateNow()
	key := remoteUpdateKey(u)
	r.updMu.Lock()
	if r.updRunning {
		r.updMu.Unlock()
		return
	}
	if r.updHistory == nil {
		r.updHistory = make(map[string]updateAttemptRecord)
	}
	if rec, ok := r.updHistory[key]; ok {
		if rec.outcome == updateOutcomeCompleted {
			r.updMu.Unlock()
			return
		}
		if rec.outcome == updateOutcomeRetryableFailure && now.Before(rec.nextRetryAt) {
			r.updMu.Unlock()
			return
		}
	}
	r.updRunning = true
	r.updMu.Unlock()
	reportToken := r.currentAgentToken()
	r.updateWG.Go(func() {
		retryableErr := false
		restarted := false
		prevRT, hadRT := os.LookupEnv(runtimeAgentTokenEnv)
		prevNodeID, hadNodeID := os.LookupEnv("VITALS_NODE_ID")
		if curTok := cmp.Or(r.currentAgentToken(), reportToken); curTok != "" {
			_ = os.Setenv(runtimeAgentTokenEnv, curTok)
		}
		if (!hadNodeID || strings.TrimSpace(prevNodeID) == "") && strings.TrimSpace(r.cfg.NodeID) != "" {
			_ = os.Setenv("VITALS_NODE_ID", strings.TrimSpace(r.cfg.NodeID))
		}
		defer func() {
			if rec := recover(); rec != nil {
				retryableErr = true
				log.Printf("执行远程更新 panic 已恢复: %v", rec)
			}
			if !restarted || retryableErr {
				if hadRT {
					_ = os.Setenv(runtimeAgentTokenEnv, prevRT)
				} else {
					_ = os.Unsetenv(runtimeAgentTokenEnv)
				}
				if hadNodeID {
					_ = os.Setenv("VITALS_NODE_ID", prevNodeID)
				} else {
					_ = os.Unsetenv("VITALS_NODE_ID")
				}
			}
			finishedAt := remoteUpdateNow()
			r.updMu.Lock()
			if r.updHistory == nil {
				r.updHistory = make(map[string]updateAttemptRecord)
			}
			rec := r.updHistory[key]
			rec.updatedAt = finishedAt
			if retryableErr {
				rec.outcome = updateOutcomeRetryableFailure
				rec.fails++
				rec.nextRetryAt = finishedAt.Add(updateFailureBackoff(rec.fails))
			} else {
				rec.outcome = updateOutcomeCompleted
				rec.fails = 0
				rec.nextRetryAt = time.Time{}
			}
			r.updSeq++
			rec.seq = r.updSeq
			r.updHistory[key] = rec
			r.pruneUpdateHistoryLocked(key)
			r.updRunning = false
			r.updMu.Unlock()
		}()
		if err := maybeApplyRemoteUpdate(ctx, func(c context.Context, id, state, ver, msg string) error {
			err := r.reportUpdateWithToken(c, reportToken, key, id, state, ver, msg)
			if state == "restarting" {
				restarted = true
			}
			return err
		}, r.cfg, &u); err != nil {
			retryableErr = true
			log.Printf("执行远程更新失败: %v", err)
		}
	})
}
func (r *agentRunner) reportUpdateWithToken(ctx context.Context, token, historyKey, updateID, state, ver, msg string) error {
	id, terminal, dup := strings.TrimSpace(updateID), isTerminalUpdateState(state), false
	if terminal && historyKey != "" {
		r.updMu.Lock()
		if rec, ok := r.updHistory[historyKey]; ok && rec.terminalState == state && rec.terminalVersion == ver {
			dup = true
		}
		r.updMu.Unlock()
	}
	if dup {
		return nil
	}
	curTok := cmp.Or(r.currentAgentToken(), strings.TrimSpace(token))
	err := r.transport.ReportUpdate(ctx, r.cfg.NodeID, curTok, id, state, ver, msg)
	if err != nil && hasStatusErr(err, codes.Unauthenticated, http.StatusUnauthorized) && r.registerAgentToken(ctx, "Agent 更新上报前重新注册") {
		curTok = cmp.Or(r.currentAgentToken(), curTok)
		if curTok != "" {
			_ = os.Setenv(runtimeAgentTokenEnv, curTok)
		}
		err = r.transport.ReportUpdate(ctx, r.cfg.NodeID, curTok, id, state, ver, msg)
	}
	if state == "restarting" {
		if liveTok := r.currentAgentToken(); liveTok != "" {
			_ = os.Setenv(runtimeAgentTokenEnv, liveTok)
		}
	}
	if err != nil {
		return err
	}
	if terminal && historyKey != "" {
		r.updMu.Lock()
		if r.updHistory == nil {
			r.updHistory = make(map[string]updateAttemptRecord)
		}
		rec := r.updHistory[historyKey]
		rec.terminalState, rec.terminalVersion = state, ver
		rec.updatedAt = remoteUpdateNow()
		r.updSeq++
		rec.seq = r.updSeq
		r.updHistory[historyKey] = rec
		r.pruneUpdateHistoryLocked(historyKey)
		r.updMu.Unlock()
	}
	return nil
}
func (r *agentRunner) collectAndReport(ctx context.Context) {
	if !r.staticAcked {
		r.collector.ForceStaticRefresh()
	}
	sample := r.collector.Collect()
	fallbackHost := sample.Hostname
	if fallbackHost == "" {
		fallbackHost = cmdutil.DefaultHostname()
	}
	sample.NodeID = cmp.Or(sample.NodeID, fallbackHost)
	sample.NodeName = cmp.Or(sample.NodeName, fallbackHost)
	sample.AgentVersion = cmp.Or(r.cfg.AgentVersion, sample.AgentVersion)
	sample.DeployMode, sample.AgentUpdateDisabled, sample.AgentRemoteUpdate = r.deployMode, r.cfg.DisableUpdate, r.updateCapable
	tests, interval := r.runtimeCfg.Snapshot()
	r.triggerProbeSweepIfNeeded(ctx, tests, interval)
	r.probeMu.Lock()
	probeSeq, hasProbe := r.probeSeq, r.probeDirty
	if hasProbe {
		sample.NetworkTestsChanged, sample.NetworkTests = true, slices.Clone(r.probeSnapshot)
		for i := range sample.NetworkTests {
			sample.NetworkTests[i].LatencyMs = clonePtr(sample.NetworkTests[i].LatencyMs)
		}
	}
	r.probeMu.Unlock()
	if !(r.configSyncNeeded && !r.remoteConfigLoaded) {
		if diskInterval := r.runtimeCfg.DiskCheckInterval(); diskInterval < 0 {
			r.resetAndCancelDiskDetails()
		} else {
			r.triggerDiskDetailsSweepIfNeeded(ctx, diskInterval)
			r.syncMountedRemoteDiskDetails()
		}
	}
	diskSnap, diskAt, diskSeq, hasDisk := r.peekPendingDiskDetails()
	if hasDisk {
		sample.DiskDetailsCollected, sample.DiskDetails, sample.DiskDetailsUpdatedAt = true, diskSnap, diskAt
	}
	metrics.SanitizeNodeStats(&sample)
	refreshConfig, err := callWithTokenRefresh(r, ctx, func(c context.Context) (bool, error) {
		return r.transport.ReportStats(c, sample, r.currentAgentToken())
	})
	if err != nil {
		r.logControlPlaneError("上报失败", err.Error(), err)
		return
	}
	if refreshConfig {
		r.syncRemoteConfig(ctx)
	} else if r.configSyncNeeded && (r.nextConfigSyncRetry.IsZero() || !time.Now().Before(r.nextConfigSyncRetry)) {
		r.nextConfigSyncRetry = time.Now().Add(agentConfigRecoveryRetryCooldown)
		r.syncRemoteConfig(ctx)
	}
	r.staticAcked = r.staticAcked || sample.StaticInfo
	if hasProbe {
		r.probeMu.Lock()
		r.probeDirty = r.probeDirty && r.probeSeq != probeSeq
		r.probeMu.Unlock()
	}
	if hasDisk {
		r.diskDetailsMu.Lock()
		r.diskDetailsDirty = r.diskDetailsDirty && r.diskDetailsSeq != diskSeq
		r.diskDetailsMu.Unlock()
	}
	r.logControlPlaneError("上报失败", "", nil)
}
func (r *agentRunner) triggerProbeSweepIfNeeded(ctx context.Context, tests []metrics.NetworkTestConfig, interval time.Duration) {
	sig, now := networkTestConfigSignature(tests), time.Now()
	r.probeMu.Lock()
	cfgChanged := sig != r.probeLastConfigSig
	if r.probeRunning || (!cfgChanged && (len(tests) == 0 || (interval == r.probeLastInterval && !r.probeNextDue.IsZero() && now.Before(r.probeNextDue)))) {
		r.probeMu.Unlock()
		return
	}
	r.probeRunning = true
	tc := slices.Clone(tests)
	r.probeWG.Go(func() {
		snap, changed, nextDue := []metrics.NetworkTestResult(nil), false, time.Time{}
		runRecovered("网络探测", func() { snap, changed, nextDue = runNetworkTestsWithCache(ctx, tc, interval, r.testCache, cfgChanged) })
		r.probeMu.Lock()
		r.probeRunning, r.probeLastConfigSig, r.probeLastInterval, r.probeNextDue = false, sig, interval, nextDue
		if cfgChanged || changed {
			r.probeSnapshot, r.probeDirty, r.probeSeq = snap, true, r.probeSeq+1
		}
		r.probeMu.Unlock()
	})
	r.probeMu.Unlock()
}
func (r *agentRunner) resetAndCancelDiskDetails() {
	r.diskDetailsMu.Lock()
	cancel := r.diskCancel
	r.diskCancel = nil
	r.diskDetailsSnapshot, r.diskDetailsUpdatedAt, r.diskDetailsDirty, r.diskDetailsLastAt = nil, 0, false, time.Time{}
	r.diskDetailsMu.Unlock()
	if cancel != nil {
		cancel()
	}
}
func (r *agentRunner) triggerDiskDetailsSweepIfNeeded(ctx context.Context, interval time.Duration) {
	if interval < 0 {
		r.resetAndCancelDiskDetails()
		return
	}
	if r.collectDiskDetails == nil {
		return
	}
	if interval <= 0 {
		interval = time.Duration(DefaultDiskCheckIntervalSec) * time.Second
	}
	r.diskDetailsMu.Lock()
	if r.diskDetailsRunning || (!r.diskDetailsLastAt.IsZero() && time.Now().Before(r.diskDetailsLastAt.Add(interval))) {
		r.diskDetailsMu.Unlock()
		return
	}
	baseCtx := ctx
	if baseCtx == nil {
		baseCtx = context.Background()
	}
	diskCtx, cancel := context.WithCancel(baseCtx)
	r.diskDetailsRunning = true
	r.diskCancel = cancel
	r.diskWG.Go(func() {
		defer cancel()
		var devices []metrics.DiskDevice
		runRecovered("硬盘详情采集", func() { devices, _ = r.collectDiskDetails(diskCtx) })
		r.diskDetailsMu.Lock()
		r.diskDetailsRunning = false
		r.diskCancel = nil
		if r.runtimeCfg.DiskCheckInterval() < 0 {
			r.diskDetailsSnapshot, r.diskDetailsUpdatedAt, r.diskDetailsDirty, r.diskDetailsLastAt = nil, 0, false, time.Time{}
		} else if diskCtx.Err() == nil {
			if now := time.Now(); len(devices) == 0 {
				r.diskDetailsLastAt = now.Add(-interval + 60*time.Second)
			} else {
				r.diskDetailsLastAt, r.diskDetailsSnapshot, r.diskDetailsUpdatedAt, r.diskDetailsDirty, r.diskDetailsSeq = now, cloneDiskDevices(devices), now.Unix(), true, r.diskDetailsSeq+1
			}
		}
		r.diskDetailsMu.Unlock()
	})
	r.diskDetailsMu.Unlock()
}
func (r *agentRunner) peekPendingDiskDetails() ([]metrics.DiskDevice, int64, uint64, bool) {
	r.diskDetailsMu.Lock()
	defer r.diskDetailsMu.Unlock()
	if !r.diskDetailsDirty {
		return nil, 0, 0, false
	}
	return cloneDiskDevices(r.diskDetailsSnapshot), r.diskDetailsUpdatedAt, r.diskDetailsSeq, true
}
func (r *agentRunner) markDiskDetailsDirtyIfPresent() {
	if r.runtimeCfg.DiskCheckInterval() < 0 {
		return
	}
	r.diskDetailsMu.Lock()
	if len(r.diskDetailsSnapshot) > 0 {
		r.diskDetailsDirty, r.diskDetailsSeq = true, r.diskDetailsSeq+1
	}
	r.diskDetailsMu.Unlock()
}
func (r *agentRunner) syncMountedRemoteDiskDetails() {
	if r.collector == nil {
		return
	}
	r.diskDetailsMu.Lock()
	defer r.diskDetailsMu.Unlock()
	if !r.diskDetailsRunning && r.collector.HasCollectedDiskDetails() {
		if mounted, ok := r.collector.MountedRemoteDiskDevices(); ok {
			if merged, changed := reconcileDiskDetailsWithRemoteMounts(r.diskDetailsSnapshot, mounted); changed {
				r.diskDetailsSnapshot, r.diskDetailsUpdatedAt, r.diskDetailsDirty, r.diskDetailsSeq = cloneDiskDevices(merged), time.Now().Unix(), true, r.diskDetailsSeq+1
			}
		}
	}
}
func reconcileDiskDetailsWithRemoteMounts(snapshot, mounted []metrics.DiskDevice) ([]metrics.DiskDevice, bool) {
	norm := func(s string) string { return strings.ToLower(strings.TrimSpace(s)) }
	sig := func(devs []metrics.DiskDevice) string {
		var items []string
		for _, d := range devs {
			if metrics.IsMountedRemoteDiskType(d.Type) {
				items = append(items, fmt.Sprintf("%s|%s|%s|%d|%d", norm(d.Name), strings.TrimSpace(d.Model), norm(d.Type), d.Total, int(math.Round(d.UsedPercent))))
			}
		}
		slices.Sort(items)
		return strings.Join(items, "\n")
	}
	if (len(snapshot) == 0 && len(mounted) == 0) || sig(snapshot) == sig(mounted) {
		return snapshot, false
	}
	merged, phys := make([]metrics.DiskDevice, 0, len(snapshot)+len(mounted)), make(map[string]bool, len(snapshot))
	for _, d := range snapshot {
		if !metrics.IsMountedRemoteDiskType(d.Type) {
			merged, phys[norm(d.Name)] = append(merged, d), true
		}
	}
	for _, d := range mounted {
		if k := norm(d.Name); metrics.IsMountedRemoteDiskType(d.Type) && (k == "" || !phys[k]) {
			merged = append(merged, d)
		}
	}
	if len(merged) == 0 {
		return nil, true
	}
	metrics.SortDiskDevices(merged)
	return merged, true
}
func cloneDiskDevices(src []metrics.DiskDevice) []metrics.DiskDevice {
	copied := slices.Clone(src)
	for i := range copied {
		copied[i].PowerOnHours, copied[i].ReadBytes, copied[i].WriteBytes = clonePtr(copied[i].PowerOnHours), clonePtr(copied[i].ReadBytes), clonePtr(copied[i].WriteBytes)
	}
	return copied
}
func hasStatusErr(err error, grpcCode codes.Code, httpCode int) bool {
	var apiErr *agentAPIStatusError
	return err != nil && (status.Code(err) == grpcCode || (errors.As(err, &apiErr) && apiErr.statusCode == httpCode))
}
func unsupportedUpdateMsg() string {
	return cmp.Or(strings.TrimSpace(updater.DefaultAgentUnsupportedUpdateMessage()), "当前平台暂不支持 Agent 自更新")
}
func maybeApplyRemoteUpdate(ctx context.Context, report updateReporter, cfg Config, update *RemoteUpdateInstruction) error {
	if update == nil || strings.TrimSpace(update.Version) == "" {
		return nil
	}
	target, current := strings.TrimSpace(update.Version), cmp.Or(strings.TrimSpace(cfg.AgentVersion), "unknown")
	log.Printf("收到远程更新指令: 当前版本=%s，目标版本=%s", current, target)
	switch {
	case updater.VersionsEqual(current, target):
		return reportUpdateState(report, update, "succeeded", target, "Agent 已运行目标版本")
	case !updater.HasVersionUpdate(current, target):
		return reportUpdateState(report, update, "failed", target, "拒绝非升级版本或无法验证的目标版本")
	case cfg.DisableUpdate:
		return reportUpdateState(report, update, "failed", target, "当前 Agent 已禁用远程更新")
	case canSelfUpdate():
		return applyBinarySelfUpdate(ctx, report, update, current, target)
	default:
		return reportUpdateState(report, update, "failed", target, unsupportedUpdateMsg())
	}
}
func runUpdateStep(ctx context.Context, report updateReporter, update *RemoteUpdateInstruction, target, updatingMsg, restartingMsg string, step func() error) error {
	if err := reportUpdateState(report, update, "updating", target, updatingMsg); err != nil {
		return err
	} else if err := step(); err != nil {
		if ctx != nil && ctx.Err() != nil && errors.Is(err, context.Canceled) {
			return err
		}
		if rErr := reportUpdateState(report, update, "failed", target, err.Error()); rErr != nil {
			return fmt.Errorf("%w；上报失败状态时又出错: %w", err, rErr)
		}
		return err
	} else if err := reportUpdateState(report, update, "restarting", target, restartingMsg); err != nil {
		log.Printf("上报 Agent 重启状态失败: %v", err)
	}
	return nil
}
func applyBinarySelfUpdate(ctx context.Context, report updateReporter, update *RemoteUpdateInstruction, current, target string) error {
	if !canSelfUpdate() {
		return reportUpdateState(report, update, "failed", target, unsupportedUpdateMsg())
	} else if err := runUpdateStep(ctx, report, update, target, "正在下载并替换 Agent 二进制", "更新包已写入，Agent 正在重启", func() error {
		return applyBinaryReleaseAsset(ctx, current, target, update.DownloadURL, update.ChecksumURL)
	}); err != nil {
		return err
	} else if err := restartSelf(); err != nil {
		if rErr := restoreExecutableBackup(); rErr != nil {
			log.Printf("Agent 重启失败后恢复二进制备份失败: %v", rErr)
		}
		_ = reportUpdateState(report, update, "failed", target, err.Error())
		return err
	}
	return nil
}
func reportUpdateState(report updateReporter, update *RemoteUpdateInstruction, state, version, message string) error {
	if report == nil {
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), updateReportTimeout)
	defer cancel()
	if update != nil {
		return report(ctx, strings.TrimSpace(update.ID), state, version, message)
	}
	return report(ctx, "", state, version, message)
}
func isTerminalUpdateState(state string) bool { return state == "succeeded" || state == "failed" }

type grpcTransportOptions struct{ fallbackBackoff, dialTimeout, callTimeout time.Duration }
type agentAPIStatusError struct {
	statusCode         int
	operation, message string
}
type agentControlPlane interface {
	RegisterNodeToken(context.Context, string, string) (string, error)
	FetchConfig(context.Context, string, string) (RemoteConfig, error)
	ReportStats(context.Context, metrics.NodeStats, string) (bool, error)
	ReportUpdate(context.Context, string, string, string, string, string, string) error
	Close() error
}
type controlPlaneTransport struct {
	httpClient                *http.Client
	baseURL, target, lastMode string
	capabilities              []string
	opts                      grpcTransportOptions
	secure                    bool
	mu                        sync.Mutex
	conn                      *grpc.ClientConn
	client                    agentrpc.AgentServiceClient
	dialErr                   error
	codecState                uint8
	grpcBackoffUntil          time.Time
	grpcBackoffDuration       time.Duration
	grpcEpoch                 uint64
}

func (e *agentAPIStatusError) Error() string {
	if e == nil {
		return ""
	}
	st, op, msg := fmt.Sprintf("status %d", e.statusCode), strings.TrimSpace(e.operation), strings.TrimSpace(e.message)
	prefix := st
	if op != "" {
		prefix = op + " " + st
	}
	if msg == "" || msg == st {
		return prefix
	}
	return prefix + ": " + msg
}
func remoteUpdateCapableForConfig(cfg Config) bool {
	return !cfg.DisableUpdate && canSelfUpdate()
}
func agentCapabilitiesForConfig(cfg Config) []string {
	if remoteUpdateCapableForConfig(cfg) {
		return []string{agentrpc.AgentCapabilityDedicatedToken, agentrpc.AgentCapabilityRemoteUpdate}
	}
	return []string{agentrpc.AgentCapabilityDedicatedToken}
}
func doAgentHTTP(ctx context.Context, client *http.Client, method, endpoint, nodeID, token string, caps []string, payload any, op string, out any) error {
	if client == nil {
		return errors.New("http client required")
	}
	if nodeID != "" {
		sep := "?"
		if strings.Contains(endpoint, "?") {
			sep = "&"
		}
		endpoint += sep + "node_id=" + url.QueryEscape(nodeID)
	}
	var body io.Reader
	if payload != nil {
		if raw, err := json.Marshal(payload); err != nil {
			return err
		} else {
			body = bytes.NewReader(raw)
		}
	}
	req, err := http.NewRequestWithContext(ctx, method, endpoint, body)
	if err != nil {
		return err
	}
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if token != "" {
		req.Header.Set("X-AGENT-TOKEN", token)
	}
	if joinedCaps := strings.Join(caps, ","); joinedCaps != "" {
		req.Header.Set(agentrpc.AgentCapabilitiesHeader, joinedCaps)
	}
	rc := *client
	rc.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	resp, err := rc.Do(req)
	if err != nil {
		return err
	}
	defer func() {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, maxAgentAPIErrorBodyBytes))
		_ = resp.Body.Close()
	}()
	if resp.StatusCode >= 300 {
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, maxAgentAPIErrorBodyBytes))
		var p struct{ Error string }
		_ = json.Unmarshal(raw, &p)
		msg := cmp.Or(strings.TrimSpace(p.Error), strings.TrimSpace(string(raw)))
		if msg == "" {
			msg = fmt.Sprintf("status %d", resp.StatusCode)
		}
		return &agentAPIStatusError{resp.StatusCode, strings.TrimSpace(op), msg}
	} else if out != nil {
		dec := json.NewDecoder(resp.Body)
		if err := dec.Decode(out); err != nil {
			return err
		} else if err := dec.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
			if err != nil {
				return err
			}
			return errors.New(op + " response has trailing data")
		}
	}
	return nil
}
func newControlPlaneTransportWithOptions(cfg Config, client *http.Client, opts grpcTransportOptions) agentControlPlane {
	if opts.fallbackBackoff <= 0 {
		opts.fallbackBackoff = defaultGRPCFallbackBackoff
	}
	if opts.dialTimeout <= 0 {
		opts.dialTimeout = defaultGRPCDialTimeout
	}
	if opts.callTimeout <= 0 {
		opts.callTimeout = defaultGRPCCallTimeout
	}
	baseURL := strings.TrimRight(cmdutil.NormalizeHTTPURL(cfg.ServerURL), "/")
	target, secure, err := parseGRPCTarget(baseURL)
	if err != nil {
		target, secure = "", false
	}
	return &controlPlaneTransport{httpClient: client, baseURL: baseURL, target: target, secure: secure, capabilities: agentCapabilitiesForConfig(cfg), opts: opts}
}
func parseGRPCTarget(serverURL string) (string, bool, error) {
	if t := cmdutil.NormalizeHTTPURL(serverURL); t == "" || !strings.Contains(t, "://") {
		return t, false, nil
	} else if parsed, err := url.Parse(t); err != nil {
		return "", false, err
	} else if parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" {
		return "", false, errors.New("invalid grpc target url")
	} else if parsed.Path != "" && parsed.Path != "/" {
		return "", false, nil
	} else if target := strings.TrimSpace(parsed.Host); target == "" {
		return "", false, errors.New("grpc target missing host")
	} else {
		if parsed.Port() == "" {
			var p string
			switch strings.ToLower(parsed.Scheme) {
			case "https":
				p = "443"
			case "http":
				p = "80"
			}
			if p != "" {
				target = net.JoinHostPort(parsed.Hostname(), p)
			}
		}
		return target, strings.EqualFold(parsed.Scheme, "https"), nil
	}
}
func (t *controlPlaneTransport) RegisterNodeToken(ctx context.Context, nodeID, bootstrapToken string) (string, error) {
	nodeID, bootstrapToken = strings.TrimSpace(nodeID), strings.TrimSpace(bootstrapToken)
	if nodeID == "" {
		return "", errors.New("node id required")
	}
	if bootstrapToken == "" {
		return "", errors.New("bootstrap token required")
	}
	return callControlPlane(t, ctx, func(c context.Context, cli agentrpc.AgentServiceClient, opt grpc.CallOption) (string, error) {
		resp, err := cli.Register(c, &agentrpc.RegisterRequest{NodeID: nodeID, BootstrapToken: bootstrapToken}, opt)
		if err != nil {
			return "", err
		}
		if resp == nil || strings.TrimSpace(resp.AgentToken) == "" {
			return "", errors.New("register response missing agent token")
		}
		return strings.TrimSpace(resp.AgentToken), nil
	}, func(c context.Context) (string, error) {
		var p RemoteConfig
		if err := doAgentHTTP(c, t.httpClient, http.MethodPost, t.baseURL+"/api/v1/agent/register", nodeID, bootstrapToken, nil, nil, "register", &p); err != nil {
			return "", err
		}
		tok := strings.TrimSpace(p.AgentToken)
		if tok == "" {
			return "", errors.New("register response missing agent token")
		}
		return tok, nil
	})
}
func (t *controlPlaneTransport) FetchConfig(ctx context.Context, nodeID, token string) (RemoteConfig, error) {
	return callControlPlane(t, ctx, func(c context.Context, cli agentrpc.AgentServiceClient, opt grpc.CallOption) (RemoteConfig, error) {
		if resp, err := cli.GetConfig(c, &agentrpc.ConfigRequest{NodeID: nodeID, AgentToken: token, Capabilities: slices.Clone(t.capabilities)}, opt); err != nil {
			return RemoteConfig{}, err
		} else {
			return RemoteConfig{AgentToken: resp.AgentToken, Tests: resp.Tests, TestIntervalSec: resp.TestIntervalSec, DiskCheckIntervalSec: resp.DiskCheckIntervalSec, Update: (*RemoteUpdateInstruction)(resp.Update)}, nil
		}
	}, func(c context.Context) (RemoteConfig, error) {
		var cfg RemoteConfig
		if nodeID == "" {
			return cfg, errors.New("node id required")
		}
		return cfg, doAgentHTTP(c, t.httpClient, http.MethodGet, t.baseURL+"/api/v1/agent/config", nodeID, token, t.capabilities, nil, "config", &cfg)
	})
}
func (t *controlPlaneTransport) ReportStats(ctx context.Context, stats metrics.NodeStats, token string) (bool, error) {
	return callControlPlane(t, ctx, func(c context.Context, cli agentrpc.AgentServiceClient, opt grpc.CallOption) (bool, error) {
		resp, err := cli.ReportStats(c, &agentrpc.ReportStatsRequest{AgentToken: token, Stats: stats}, opt)
		return err == nil && resp != nil && resp.RefreshConfig, err
	}, func(c context.Context) (bool, error) {
		var res struct {
			RefreshConfig bool `json:"refresh_config"`
		}
		return res.RefreshConfig, doAgentHTTP(c, t.httpClient, http.MethodPost, t.baseURL+"/api/v1/ingest", "", token, nil, stats, "ingest", &res)
	})
}
func (t *controlPlaneTransport) ReportUpdate(ctx context.Context, nodeID, token, updateID, state, version, message string) error {
	_, err := callControlPlane(t, ctx, func(c context.Context, cli agentrpc.AgentServiceClient, opt grpc.CallOption) (struct{}, error) {
		_, err := cli.ReportUpdate(c, &agentrpc.ReportUpdateRequest{NodeID: nodeID, AgentToken: token, UpdateID: updateID, State: state, Version: version, Message: message}, opt)
		return struct{}{}, err
	}, func(c context.Context) (struct{}, error) {
		return struct{}{}, doAgentHTTP(c, t.httpClient, http.MethodPost, t.baseURL+"/api/v1/agent/update/report", "", token, nil, map[string]string{"node_id": nodeID, "update_id": updateID, "state": state, "version": version, "message": message}, "update report", nil)
	})
	return err
}
func (t *controlPlaneTransport) Close() error {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.closeGRPCLocked()
}
func (t *controlPlaneTransport) closeGRPCLocked() error {
	var err error
	if t.conn != nil {
		err, t.conn, t.client = t.conn.Close(), nil, nil
	}
	t.dialErr, t.codecState = nil, grpcCodecProbing
	return err
}
func (t *controlPlaneTransport) prepareGRPC(ctx context.Context) (agentrpc.AgentServiceClient, context.Context, context.CancelFunc, uint8, uint64, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.target == "" || !time.Now().After(t.grpcBackoffUntil) {
		return nil, nil, nil, 0, 0, nil
	}
	epoch := t.grpcEpoch
	if t.client == nil {
		if t.dialErr != nil {
			return nil, nil, nil, 0, epoch, status.Errorf(codes.Unavailable, "grpc dial failed: %v", t.dialErr)
		}
		var creds credentials.TransportCredentials
		if t.secure {
			creds = credentials.NewTLS(&tls.Config{MinVersion: tls.VersionTLS12})
		} else {
			creds = insecure.NewCredentials()
		}
		if conn, err := grpc.NewClient(t.target, grpc.WithDisableServiceConfig(), grpc.WithKeepaliveParams(keepalive.ClientParameters{Time: 20 * time.Second, Timeout: 10 * time.Second, PermitWithoutStream: true}), grpc.WithConnectParams(grpc.ConnectParams{Backoff: backoff.Config{BaseDelay: time.Second, Multiplier: 1.6, Jitter: 0.2, MaxDelay: 10 * time.Second}, MinConnectTimeout: t.opts.dialTimeout}), grpc.WithTransportCredentials(creds)); err != nil {
			t.dialErr = err
			return nil, nil, nil, 0, epoch, status.Errorf(codes.Unavailable, "grpc dial failed: %v", err)
		} else {
			t.conn, t.client = conn, agentrpc.NewAgentServiceClient(conn)
		}
	}
	if st := t.conn.GetState(); st == connectivity.Shutdown {
		_ = t.closeGRPCLocked()
		return nil, nil, nil, 0, epoch, status.Error(codes.Unavailable, "grpc transport shutdown")
	} else if st == connectivity.Idle {
		t.conn.Connect()
	}
	callCtx, cancel := context.WithTimeout(ctx, t.opts.callTimeout)
	return t.client, callCtx, cancel, t.codecState, epoch, nil
}
func callControlPlane[T any](t *controlPlaneTransport, ctx context.Context, grpcFn func(context.Context, agentrpc.AgentServiceClient, grpc.CallOption) (T, error), httpFn func(context.Context) (T, error)) (T, error) {
	callHTTP := func() (T, error) {
		res, err := httpFn(ctx)
		if err == nil {
			t.mu.Lock()
			t.lastMode = "http"
			t.mu.Unlock()
		}
		return res, err
	}
	cli, callCtx, cancel, cs, epoch, err := t.prepareGRPC(ctx)
	if cli == nil && err == nil {
		return callHTTP()
	}
	var res T
	if err == nil {
		codecName := agentrpc.BinCodecName
		if cs == grpcCodecGob {
			codecName = agentrpc.GobCodecName
		}
		if res, err = grpcFn(callCtx, cli, grpc.CallContentSubtype(codecName)); err == nil && cs == grpcCodecProbing {
			t.mu.Lock()
			if t.codecState == grpcCodecProbing {
				t.codecState = grpcCodecBin
			}
			t.mu.Unlock()
		} else if err != nil && cs == grpcCodecProbing && (ctx == nil || ctx.Err() == nil) && !shouldFallbackToHTTP(err) && slices.Contains([]codes.Code{codes.Unimplemented, codes.Internal}, status.Code(err)) {
			gobCtx, gobCancel := context.WithTimeout(ctx, t.opts.callTimeout)
			res, err = grpcFn(gobCtx, cli, grpc.CallContentSubtype(agentrpc.GobCodecName))
			gobCancel()
			if err == nil {
				t.mu.Lock()
				if t.codecState == grpcCodecProbing {
					t.codecState = grpcCodecGob
				}
				t.mu.Unlock()
			}
		}
		cancel()
	}
	if err == nil {
		t.mu.Lock()
		if t.lastMode == "http" {
			log.Printf("gRPC 控制链路已恢复")
		}
		t.grpcBackoffDuration, t.grpcBackoffUntil, t.lastMode = 0, time.Time{}, "grpc"
		t.mu.Unlock()
		return res, nil
	} else if (ctx != nil && ctx.Err() != nil) || !shouldFallbackToHTTP(err) {
		var zero T
		return zero, err
	}
	t.mu.Lock()
	if t.grpcEpoch == epoch {
		next := t.opts.fallbackBackoff
		if t.grpcBackoffDuration > 0 {
			next = min(t.grpcBackoffDuration*2, maxGRPCFallbackBackoff)
		} else {
			next = min(next, maxGRPCFallbackBackoff)
		}
		state := "not_initialized"
		if t.conn != nil {
			state = t.conn.GetState().String()
		}
		t.grpcBackoffDuration, t.grpcBackoffUntil, t.grpcEpoch, t.lastMode = next, time.Now().Add(next), t.grpcEpoch+1, "http"
		_ = t.closeGRPCLocked()
		log.Printf("gRPC 控制链路不可用，已回退 HTTP 并退避 %s: target=%s state=%s err=%v", next, t.target, state, err)
	}
	t.mu.Unlock()
	return callHTTP()
}
func shouldFallbackToHTTP(err error) bool {
	if err == nil {
		return false
	} else if st, ok := status.FromError(err); ok {
		msg := strings.ToLower(st.Message())
		return slices.Contains([]codes.Code{codes.Unavailable, codes.Unimplemented, codes.DeadlineExceeded}, st.Code()) ||
			(slices.Contains([]codes.Code{codes.Internal, codes.Unknown}, st.Code()) && slices.ContainsFunc([]string{"transport", "content-type", "http status", "rst_stream", "http_1_1_required"}, func(s string) bool { return strings.Contains(msg, s) })) ||
			slices.ContainsFunc([]string{"unexpected http status code", "received unexpected content-type", "missing http content-type"}, func(s string) bool { return strings.Contains(msg, s) })
	}
	msg := strings.ToLower(err.Error())
	return slices.ContainsFunc([]string{"unexpected eof", "malformed http response", "http status code", "content-type", "connection refused", "no connection established", "error reading server preface"}, func(s string) bool { return strings.Contains(msg, s) })
}

type NodeIDOptions struct {
	Explicit, HostRoot string
	IsDocker           bool
}

func validateNodeID(raw string) (string, error) {
	if id := strings.TrimSpace(raw); id == "" || len(id) > maxNodeIDBytes || id == "." || id == ".." || filepath.IsAbs(id) || strings.ContainsAny(id, `/\`) || strings.ContainsFunc(id, func(r rune) bool { return r < 0x20 || r == 0x7f }) {
		return "", fmt.Errorf("节点 ID %q 无效: %w", id, os.ErrInvalid)
	} else {
		return id, nil
	}
}
func isValidFingerprintValue(v string) bool {
	lo := strings.ToLower(strings.TrimSpace(v))
	return !slices.Contains(placeholderFPValues, lo) && strings.Trim(lo, "0f- ") != ""
}
func deriveDeterministicNodeID(fp string) string {
	return uuid.NewSHA1(uuid.NameSpaceURL, []byte("vitals-node:"+strings.TrimSpace(fp))).String()
}
func ResolveOrCreateNodeIDWithOptions(opts NodeIDOptions) (string, error) {
	opts.Explicit, opts.HostRoot = strings.TrimSpace(opts.Explicit), strings.TrimSpace(opts.HostRoot)
	if opts.Explicit != "" {
		return validateNodeID(opts.Explicit)
	}
	if opts.HostRoot != "" {
		if v, err := resolveStableDockerNodeID(opts.HostRoot); err == nil {
			return v, nil
		} else if !errors.Is(err, os.ErrNotExist) {
			return "", err
		}
	}
	if !opts.IsDocker {
		if fp, err := readNativeHostFingerprint(); err == nil {
			return deriveDeterministicNodeID(fp), nil
		}
	}
	id, err := newRandomNodeUUID()
	if err != nil {
		return "", fmt.Errorf("generate node uuid: %w", err)
	}
	nodeID := strings.TrimSpace(id.String())
	if nodeID == "" {
		return "", errors.New("generated node id is empty")
	}
	return nodeID, nil
}
func readNativeHostFingerprint() (string, error) {
	if runtime.GOOS != "windows" {
		if fp, err := readStableHostFingerprint("/"); err == nil {
			return fp, nil
		}
	}
	if hid, err := readNativeHostID(); err == nil && isValidFingerprintValue(hid) {
		return "host-id=" + strings.TrimSpace(hid), nil
	}
	if hn, err := os.Hostname(); err == nil {
		if t := strings.TrimSpace(hn); t != "" && !slices.Contains([]string{"localhost", "localhost.localdomain", "localhost4", "localhost6"}, strings.ToLower(t)) {
			return "hostname=" + t, nil
		}
	}
	return "", os.ErrNotExist
}
func resolveStableDockerNodeID(hostRoot string) (string, error) {
	if fp, err := readStableHostFingerprint(hostRoot); err != nil {
		return "", err
	} else {
		return deriveDeterministicNodeID(fp), nil
	}
}
func readStableHostFingerprint(hostRoot string) (string, error) {
	root := filepath.Clean(strings.TrimSpace(hostRoot))
	if root == "" || root == "." {
		return "", os.ErrNotExist
	}
	readSrc := func(rel string) string {
		p, err := resolveHostRootPath(root, filepath.FromSlash(rel))
		var v string
		if err == nil {
			v, err = readTrimmedFile(p)
		}
		if err == nil {
			if isValidFingerprintValue(v) {
				return v
			}
		} else if !errors.Is(err, os.ErrNotExist) && !errors.Is(err, os.ErrInvalid) {
			log.Printf("机器指纹源 %s 不可读，跳过: %v", filepath.Join(root, rel), err)
		}
		return ""
	}
	for _, s := range [3][2]string{{"machine-id=", "etc/machine-id"}, {"machine-id=", "var/lib/dbus/machine-id"}, {"product-uuid=", "sys/class/dmi/id/product_uuid"}} {
		if v := readSrc(s[1]); v != "" {
			return s[0] + v, nil
		}
	}
	if s1, s2 := readSrc("sys/class/dmi/id/product_serial"), readSrc("sys/class/dmi/id/board_serial"); s1 != "" && s2 != "" {
		return "product-serial=" + s1 + "\nboard-serial=" + s2, nil
	} else if s1 != "" {
		return "product-serial=" + s1, nil
	} else if s2 != "" {
		return "board-serial=" + s2, nil
	} else if v := readSrc("etc/hostname"); v != "" && !slices.Contains([]string{"localhost", "localhost.localdomain", "localhost4", "localhost6"}, strings.ToLower(strings.TrimSpace(v))) {
		return "hostname=" + v, nil
	}
	return "", os.ErrNotExist
}
func resolveHostRootPath(root, relPath string) (string, error) {
	cur := filepath.Join(root, filepath.Clean(relPath))
	for range 8 {
		cur = filepath.Clean(cur)
		if rel, err := filepath.Rel(root, cur); err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			return "", os.ErrPermission
		}
		info, err := os.Lstat(cur)
		if err != nil {
			return "", err
		}
		if info.Mode()&os.ModeSymlink == 0 {
			return cur, nil
		}
		target, err := os.Readlink(cur)
		if err != nil {
			return "", err
		}
		if filepath.IsAbs(target) {
			cur = filepath.Join(root, strings.TrimPrefix(filepath.Clean(target), string(filepath.Separator)))
		} else {
			cur = filepath.Join(filepath.Dir(cur), target)
		}
	}
	return "", os.ErrInvalid
}
func readTrimmedFile(filePath string) (string, error) {
	if p := strings.TrimSpace(filePath); p == "" {
		return "", os.ErrNotExist
	} else if data, err := os.ReadFile(p); err != nil {
		return "", err
	} else if t := strings.TrimSpace(strings.TrimPrefix(string(data), "\ufeff")); t != "" {
		return t, nil
	} else {
		return "", fmt.Errorf("文件 %s 内容为空: %w", p, os.ErrInvalid)
	}
}
func (r *agentRunner) currentAgentToken() string {
	r.tokenMu.Lock()
	defer r.tokenMu.Unlock()
	return r.agentToken
}
func (r *agentRunner) updateAgentToken(next string) {
	if t := strings.TrimSpace(next); t != "" {
		r.tokenMu.Lock()
		r.agentToken = t
		r.tokenMu.Unlock()
	}
}

type probeLookupFunc func(context.Context, string) ([]net.IP, error)
type cachedTest struct {
	lastRun time.Time
	result  metrics.NetworkTestResult
}

func testKey(c metrics.NetworkTestConfig) string {
	if h := strings.TrimSpace(c.Host); h != "" {
		return strings.ToLower(fmt.Sprintf("%s|%s|%d|%s|public=%t|interval=%d", c.Type, h, c.Port, c.Name, c.PublicOnly, c.IntervalSec))
	}
	return ""
}
func networkTestConfigSignature(configs []metrics.NetworkTestConfig) string {
	keys := make([]string, len(configs))
	for i, c := range configs {
		keys[i] = testKey(c)
	}
	return strings.Join(keys, ",")
}
func runNetworkTestsWithCache(ctx context.Context, configs []metrics.NetworkTestConfig, defIv time.Duration, cache map[string]cachedTest, forceFull bool) (ordered []metrics.NetworkTestResult, changed bool, nextDue time.Time) {
	if len(configs) == 0 {
		changed = len(cache) > 0
		clear(cache)
		if changed {
			ordered = []metrics.NetworkTestResult{}
		}
		return ordered, changed, nextDue
	}
	if defIv <= 0 {
		defIv = DefaultTestInterval
	}
	now := time.Now()
	iv := func(sec int) time.Duration {
		if sec > 0 {
			return time.Duration(sec) * time.Second
		}
		return defIv
	}
	due, valid := make([]metrics.NetworkTestConfig, 0, len(configs)), make(map[string]bool, len(configs))
	for _, c := range configs {
		if k := testKey(c); k != "" && !valid[k] {
			valid[k] = true
			if entry, ok := cache[k]; !ok || now.Sub(entry.lastRun) >= iv(c.IntervalSec) {
				due = append(due, c)
			}
		}
	}
	if len(due) > maxNetTestWorkers {
		slices.SortStableFunc(due, func(a, b metrics.NetworkTestConfig) int {
			return cache[testKey(a)].lastRun.Compare(cache[testKey(b)].lastRun)
		})
		due = due[:maxNetTestWorkers]
	}
	changed = len(due) > 0
	for i, res := range runNetworkTests(ctx, due) {
		cache[testKey(due[i])] = cachedTest{time.Now(), res}
	}
	for k := range cache {
		if !valid[k] {
			delete(cache, k)
			changed = true
		}
	}
	if changed || forceFull {
		ordered = make([]metrics.NetworkTestResult, 0, len(valid))
	}
	missing := false
	for _, c := range configs {
		if k := testKey(c); valid[k] {
			valid[k] = false
			if entry, ok := cache[k]; !ok {
				missing, nextDue = true, time.Time{}
			} else {
				if d := entry.lastRun.Add(iv(c.IntervalSec)); !missing && (nextDue.IsZero() || d.Before(nextDue)) {
					nextDue = d
				}
				if changed || forceFull {
					ordered = append(ordered, entry.result)
				}
			}
		}
	}
	return
}
func runNetworkTests(ctx context.Context, configs []metrics.NetworkTestConfig) []metrics.NetworkTestResult {
	if len(configs) == 0 {
		return nil
	}
	results, sem := make([]metrics.NetworkTestResult, len(configs)), make(chan struct{}, min(len(configs), maxNetTestWorkers))
	var wg sync.WaitGroup
	for i, cfg := range configs {
		if ctx != nil && ctx.Err() != nil {
			st := "error"
			if errors.Is(ctx.Err(), context.DeadlineExceeded) {
				st = "timeout"
			}
			results[i] = metrics.NetworkTestResult{Name: cfg.Name, Type: cfg.Type, Host: cfg.Host, Port: cfg.Port, PacketLoss: 100, Status: st, Error: ctx.Err().Error(), CheckedAt: time.Now().Unix()}
			continue
		}
		sem <- struct{}{}
		wg.Go(func() {
			defer func() {
				if rec := recover(); rec != nil {
					log.Printf("网络测试 %s panic 已恢复: %v", cfg.Name, rec)
					results[i] = metrics.NetworkTestResult{Name: cfg.Name, Type: cfg.Type, Host: cfg.Host, Port: cfg.Port, PacketLoss: 100, Status: "error", Error: fmt.Sprintf("panic: %v", rec), CheckedAt: time.Now().Unix()}
				}
				<-sem
			}()
			results[i] = runSingleNetworkTest(ctx, cfg, time.Now, testTCP, pingHost)
		})
	}
	wg.Wait()
	return results
}
func runSingleNetworkTest(ctx context.Context, cfg metrics.NetworkTestConfig, now func() time.Time, tcpProbe func(context.Context, string, int) (*float64, string, string), icmpProbe func(context.Context, string) (*float64, float64, string, string)) (res metrics.NetworkTestResult) {
	defer func() { res.CheckedAt = now().Unix() }()
	kind := strings.ToLower(strings.TrimSpace(cfg.Type))
	if kind == "" {
		if cfg.Port > 0 {
			kind = "tcp"
		} else {
			kind = "icmp"
		}
	}
	port := 0
	if kind != "icmp" {
		port = cmp.Or(cfg.Port, defaultTCPPort)
	}
	res = metrics.NetworkTestResult{Name: cfg.Name, Type: kind, Host: cfg.Host, Port: port, Status: "error", PacketLoss: 100}
	if kind != "tcp" && kind != "icmp" {
		res.Error = fmt.Sprintf("不支持的网络测试类型: %s", kind)
	} else if kind == "tcp" && (port < 1 || port > 65535) {
		res.Error = fmt.Sprintf("TCP 端口无效: %d", port)
	} else {
		hosts, err := []string{strings.TrimSpace(cfg.Host)}, error(nil)
		if cfg.PublicOnly {
			hosts, err = resolvePublicProbeHostWithResolver(ctx, cfg.Host, lookupProbeHostIPs)
		} else {
			err = validateProbeHost(hosts[0])
		}
		if err != nil {
			res.Error = err.Error()
		} else if kind == "tcp" {
			res.LatencyMs, res.Status, res.Error = probeTCPCandidates(ctx, hosts, port, tcpProbe)
			if res.Status == "ok" {
				res.PacketLoss = 0
			} else {
				res.PacketLoss = 100
			}
		} else {
			res.LatencyMs, res.PacketLoss, res.Status, res.Error = probeICMPCandidates(ctx, hosts, icmpProbe)
		}
	}
	return
}
func probeCandidates(ctx context.Context, hosts []string, roundBudget, singleBudget time.Duration, aggregateErrs bool, fn func(context.Context, string) (*float64, float64, string, string)) (lat *float64, loss float64, st, errText string) {
	ctx, cancel := context.WithTimeout(ctx, roundBudget)
	defer cancel()
	var failures []string
	for i, host := range hosts {
		budget := singleBudget
		if dl, ok := ctx.Deadline(); ok {
			budget = min(budget, time.Until(dl))
		}
		if err := ctx.Err(); err != nil || budget <= 0 {
			if i == 0 {
				if err == nil {
					err = context.DeadlineExceeded
				}
				st = "error"
				if errors.Is(err, context.DeadlineExceeded) {
					st = "timeout"
				}
				return nil, 100, st, err.Error()
			}
			break
		}
		pCtx, pCancel := context.WithTimeout(ctx, budget)
		lat, loss, st, errText = fn(pCtx, host)
		pCancel()
		if st == "ok" {
			return lat, loss, st, ""
		} else if aggregateErrs {
			failures = append(failures, host+": "+errText)
		}
	}
	if aggregateErrs && len(failures) > 1 {
		shown := failures[:min(len(failures), 3)]
		errText = strings.Join(shown, "; ")
		if len(failures) > len(shown) {
			errText += fmt.Sprintf("（另有 %d 个地址失败）", len(failures)-len(shown))
		}
	}
	return
}
func probeICMPCandidates(ctx context.Context, hosts []string, probe func(context.Context, string) (*float64, float64, string, string)) (*float64, float64, string, string) {
	return probeCandidates(ctx, hosts, icmpRoundTimeout, icmpTimeout, false, probe)
}
func probeTCPCandidates(ctx context.Context, hosts []string, port int, probe func(context.Context, string, int) (*float64, string, string)) (*float64, string, string) {
	lat, _, st, errText := probeCandidates(ctx, hosts, tcpRoundTimeout, tcpTimeout, true, func(c context.Context, h string) (*float64, float64, string, string) {
		l, s, e := probe(c, h, port)
		return l, 0, s, e
	})
	return lat, st, errText
}
func validateProbeHost(host string) error {
	host = strings.TrimSpace(host)
	if host == "" {
		return errors.New("host 不能为空")
	}
	if len(host) > 253 {
		return errors.New("host 超长（>253 字节）")
	}
	if net.ParseIP(host) == nil {
		for label := range strings.SplitSeq(host, ".") {
			if !dnsLabelRegex.MatchString(label) {
				return errors.New("host 格式无效")
			}
		}
	}
	return nil
}
func resolvePublicProbeHostWithResolver(ctx context.Context, host string, lookup probeLookupFunc) ([]string, error) {
	checkIP := func(ip net.IP) (string, error) {
		if !netguard.IsAllowedPublicIP(ip) {
			return "", errors.New("远程网络测试不允许使用本地或内网地址")
		}
		addr, _ := netguard.AddrFromIP(ip)
		return addr.String(), nil
	}
	name := strings.TrimSuffix(strings.ToLower(strings.TrimSpace(host)), ".")
	if ip := net.ParseIP(name); ip != nil {
		lit, err := checkIP(ip)
		if err != nil {
			return nil, err
		}
		return []string{lit}, nil
	} else if err := validateProbeHost(name); err != nil {
		return nil, err
	} else if name == "localhost" || strings.HasSuffix(name, ".localhost") || !strings.Contains(name, ".") {
		return nil, errors.New("远程网络测试不允许使用本地或内网主机名")
	}
	if ctx == nil {
		ctx = context.Background()
	}
	lCtx, cancel := context.WithTimeout(ctx, publicProbeLookupTimeout)
	defer cancel()
	if lookup == nil {
		lookup = lookupProbeHostIPs
	}
	ips, err := lookup(lCtx, name)
	if err != nil || len(ips) == 0 {
		if err == nil {
			err = errors.New("empty address set")
		}
		return nil, fmt.Errorf("解析远程网络测试主机失败: %w", err)
	}
	resolved := make([]string, 0, min(len(ips), maxProbeCandidates))
	for _, ip := range ips {
		if lit, err := checkIP(ip); err != nil {
			return nil, err
		} else if len(resolved) < maxProbeCandidates && !slices.Contains(resolved, lit) {
			resolved = append(resolved, lit)
		}
	}
	return resolved, nil
}
func newPingCommandForOS(ctx context.Context, goos, pingPath, ping6Path, host string) *exec.Cmd {
	count, isIPv6, bin := strconv.Itoa(pingSampleCount), strings.Contains(host, ":"), pingPath
	args := []string{"-c", count, "-W", "2", host}
	switch {
	case goos == "windows":
		args = []string{"-n", count, "-w", "2000", host}
	case goos == "darwin" && isIPv6:
		bin, args = cmp.Or(strings.TrimSpace(ping6Path), "/sbin/ping6"), []string{"-c", count, host}
	case goos == "freebsd" && isIPv6:
		args = []string{"-6", "-c", count, host}
	case goos == "darwin" || goos == "freebsd":
		args[3] = "2000"
	}
	cmd := exec.CommandContext(ctx, bin, args...)
	cmdutil.HideWindow(cmd)
	return cmd
}
func parsePingOutput(o string) (*float64, float64, string, string) {
	return parsePingOutputForOS(runtime.GOOS, o)
}
func parsePingOutputForOS(goos, output string) (lat *float64, loss float64, st, errText string) {
	parseF := func(m []string, i int) *float64 {
		if len(m) > i {
			if v, err := strconv.ParseFloat(m[i], 64); err == nil && !math.IsNaN(v) && !math.IsInf(v, 0) && v >= 0 {
				return &v
			}
		}
		return nil
	}
	lossPtr := parseF(pingLossRegex.FindStringSubmatch(output), 1)
	if lossPtr == nil || *lossPtr == 0 {
		for _, re := range pingCountRegexes {
			if m := re.FindStringSubmatch(output); len(m) > 2 {
				sent, e1 := strconv.Atoi(m[1])
				recv, e2 := strconv.Atoi(m[2])
				val := 0.0
				if e1 == nil && e2 == nil && sent > 0 {
					val = float64(max(sent-recv, 0)) / float64(sent) * 100
				}
				lossPtr = new(val)
				break
			}
		}
	}
	if goos == "windows" {
		winSum, winCnt := 0.0, 0
		for line := range strings.SplitSeq(output, "\n") {
			if m := pingWindowsReplyTimeRegex.FindAllStringSubmatch(line, -1); len(m) == 1 {
				if v, err := strconv.ParseFloat(m[0][2], 64); err == nil && !math.IsNaN(v) && !math.IsInf(v, 0) && v >= 0 {
					if m[0][1] == "<" && v <= 1 {
						v = 0.5
					}
					winSum, winCnt = winSum+v, winCnt+1
				}
			}
		}
		if lossPtr == nil && winCnt > 0 && winCnt <= pingSampleCount {
			lossPtr = new(float64(pingSampleCount-winCnt) * 100 / float64(pingSampleCount))
		}
		if lat = parseF(pingWindowsAverageRegex.FindStringSubmatch(output), 1); lat == nil && winCnt > 0 {
			if avg := winSum / float64(winCnt); !math.IsNaN(avg) && !math.IsInf(avg, 0) && avg >= 0 {
				lat = new(avg)
			}
		}
	} else if lat = parseF(pingUnixAverageRegex.FindStringSubmatch(output), 2); lat == nil {
		if all := pingReplyTimeRegex.FindAllStringSubmatch(output, -1); len(all) > 0 {
			lat = parseF(all[len(all)-1], 1)
		}
	}
	if lossPtr != nil {
		loss = *lossPtr
	} else if lo := strings.ToLower(output); lat == nil && (strings.Contains(output, "100%") || strings.Contains(lo, "timeout") || strings.Contains(lo, "timed out")) {
		loss = 100
	}
	clampedLoss := max(min(loss, 100), 0)
	if loss >= 100 {
		return nil, clampedLoss, "timeout", ""
	}
	if lat == nil {
		return nil, clampedLoss, "error", ""
	}
	return lat, clampedLoss, "ok", ""
}
