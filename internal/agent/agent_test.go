package agent

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"vitals/internal/agentrpc"
	"vitals/internal/metrics"
	"vitals/internal/updater"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type fakeControlPlane struct {
	mu            sync.Mutex
	reportedStats []metrics.NodeStats
	updateReports []fakeUpdateReport
	reportErr     error
	fetchErr      error
	remoteCfg     RemoteConfig
}

type fakeUpdateReport struct {
	nodeID, token, updateID, state, version, message string
}

func (f *fakeControlPlane) RegisterNodeToken(context.Context, string, string) (string, error) {
	return "", nil
}

func (f *fakeControlPlane) FetchConfig(context.Context, string, string) (RemoteConfig, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.fetchErr != nil {
		return RemoteConfig{}, f.fetchErr
	}
	return f.remoteCfg, nil
}

func (f *fakeControlPlane) ReportStats(_ context.Context, stats metrics.NodeStats, _ string) (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.reportErr != nil {
		return false, f.reportErr
	}
	f.reportedStats = append(f.reportedStats, stats)
	return false, nil
}

func (f *fakeControlPlane) ReportUpdate(_ context.Context, nodeID, token, updateID, state, version, message string) error {
	f.mu.Lock()
	f.updateReports = append(f.updateReports, fakeUpdateReport{
		nodeID: nodeID, token: token, updateID: updateID, state: state, version: version, message: message,
	})
	f.mu.Unlock()
	return nil
}

func (f *fakeControlPlane) Close() error { return nil }

func TestPingProbeParsingAndOSCommandContract(t *testing.T) {
	const (
		gbkPrefix = "\xc0\xb4\xd7\xd4 1.1.1.1 \xb5\xc4\xbb\xd8\xb8\xb4: \xd7\xd6\xbd\xda=32 \xca\xb1\xbc\xe4"
		gbkTO     = "\xc7\xeb\xc7\xf3\xb3\xac\xca\xb1\xa1\xa3\r\n"
	)
	for _, tc := range []struct {
		name      string
		goos      string
		output    string
		wantSt    string
		wantLoss  float64
		wantLat   float64
		wantNoLat bool
	}{
		{"macOS partial loss", "", "PING 1.1.1.1 (1.1.1.1): 56 data bytes\nRequest timeout for icmp_seq 0\n64 bytes from 1.1.1.1: icmp_seq=1 ttl=57 time=10.0 ms\n64 bytes from 1.1.1.1: icmp_seq=2 ttl=57 time=14.0 ms\n--- 1.1.1.1 ping statistics ---\n3 packets transmitted, 2 packets received, 33.3% packet loss\nround-trip min/avg/max/stddev = 10.0/12.0/14.0/2.0 ms", "ok", 33.3, 12.0, false},
		{"hostname containing timeout", "", "PING timeout-check.example.com (93.184.216.34): 56 data bytes\n64 bytes from 93.184.216.34: icmp_seq=0 ttl=56 time=15.0 ms\n--- timeout-check.example.com ping statistics ---\n3 packets transmitted, 3 packets received, 0.0% packet loss\nround-trip min/avg/max/stddev = 14.0/15.0/16.0/1.0 ms", "ok", 0, 15.0, false},
		{"100% loss summary", "", "3 packets transmitted, 0 packets received, 100.0% packet loss", "timeout", 100, 0, true},
		{"raw timeout lines", "", "Request timed out.\nRequest timed out.", "timeout", 100, 0, true},
		{"linux iputils summary time ignored as RTT", "", "PING 198.51.100.1 (198.51.100.1) 56(84) bytes of data.\n--- 198.51.100.1 ping statistics ---\n3 packets transmitted, 0 received, 100% packet loss, time 2045ms", "timeout", 100, 0, true},
		{"reply time fallback without rtt summary", "", "PING 1.1.1.1 (1.1.1.1) 56(84) bytes of data.\n64 bytes from 1.1.1.1: icmp_seq=1 ttl=57 time=12.5 ms\n--- 1.1.1.1 ping statistics ---\n1 packets transmitted, 1 received, 0% packet loss, time 0ms", "ok", 0, 12.5, false},
		{"windows chinese UTF-8", "windows", "正在 Ping 1.1.1.1 具有 32 字节的数据:\n来自 1.1.1.1 的回复: 字节=32 时间<1ms TTL=57\n来自 1.1.1.1 的回复: 字节=32 时间=12ms TTL=57\n来自 1.1.1.1 的回复: 字节=32 时间=14ms TTL=57\n    数据包: 已发送 = 3，已接收 = 3，丢失 = 0 (0% 丢失)，\n    最短 = 0ms，最长 = 14ms，平均 = 8ms", "ok", 0, 8.0, false},
		{"windows GBK garbled replies", "windows", gbkPrefix + "<1ms TTL=57\r\n" + gbkPrefix + "=12ms TTL=57\r\n" + gbkPrefix + "=12ms TTL=57\r\n    \xca\xfd\xbe\xdd\xb0\xfc: \xd2\xd1\xb7\xa2\xcb\xcd = 3\xa3\xac\xd2\xd1\xbd\xd3\xca\xd5 = 3\xa3\xac\xb6\xaa\xca\xa7 = 0 (0% \xb6\xaa\xca\xa7)\r\n    \xd7\xee\xb6\xcc = 0ms\xa3\xac\xd7\xee\xb3\xa4 = 12ms\xa3\xac\xc6\xbd\xbe\xf9 = 8ms\r\n", "ok", 0, (0.5 + 12 + 12) / 3.0, false},
		{"windows GBK partial loss", "windows", gbkPrefix + "=10ms TTL=57\r\n" + gbkTO + gbkPrefix + "=20ms TTL=57\r\n    \xd7\xee\xb6\xcc = 10ms\xa3\xac\xd7\xee\xb3\xa4 = 20ms\xa3\xac\xc6\xbd\xbe\xf9 = 15ms\r\n", "ok", 33.33, 15.0, false},
		{"windows GBK 100% timeout", "windows", gbkTO + gbkTO + gbkTO + "    \xca\xfd\xbe\xdd\xb0\xfc: \xd2\xd1\xb7\xa2\xcb\xcd = 3\xa3\xac\xd2\xd1\xbd\xd3\xca\xd5 = 0\xa3\xac\xb6\xaa\xca\xa7 = 3 (100% \xb6\xaa\xca\xa7)\r\n", "timeout", 100, 0, true},
	} {
		var (
			lat    *float64
			loss   float64
			status string
		)
		if tc.goos == "" {
			lat, loss, status, _ = parsePingOutput(tc.output)
		} else {
			lat, loss, status, _ = parsePingOutputForOS(tc.goos, tc.output)
		}
		if status != tc.wantSt || math.Abs(loss-tc.wantLoss) > 0.1 {
			t.Fatalf("%s: got status=%q loss=%.2f, want %q/%.2f", tc.name, status, loss, tc.wantSt, tc.wantLoss)
		}
		if tc.wantNoLat && lat != nil {
			t.Fatalf("%s: expected nil latency, got %.2f", tc.name, *lat)
		}
		if !tc.wantNoLat && (lat == nil || math.Abs(*lat-tc.wantLat) > 0.05) {
			t.Fatalf("%s: expected latency≈%.2f, got %v", tc.name, tc.wantLat, lat)
		}
	}

	ctx := context.Background()
	for _, cmdCase := range []struct {
		goos, ping, ping6, host string
		want                    []string
	}{
		{"darwin", "/sbin/ping", "/sbin/ping6", "1.1.1.1", []string{"/sbin/ping", "-c", "3", "-W", "2000", "1.1.1.1"}},
		{"darwin", "/sbin/ping", "/sbin/ping6", "2606:4700:4700::1111", []string{"/sbin/ping6", "-c", "3", "2606:4700:4700::1111"}},
		{"freebsd", "/sbin/ping", "", "1.1.1.1", []string{"/sbin/ping", "-c", "3", "-W", "2000", "1.1.1.1"}},
		{"freebsd", "/sbin/ping", "", "2606:4700:4700::1111", []string{"/sbin/ping", "-6", "-c", "3", "2606:4700:4700::1111"}},
	} {
		if got := newPingCommandForOS(ctx, cmdCase.goos, cmdCase.ping, cmdCase.ping6, cmdCase.host).Args; !slices.Equal(got, cmdCase.want) {
			t.Fatalf("%s/%s: got args %v, want %v", cmdCase.goos, cmdCase.host, got, cmdCase.want)
		}
	}
}

func TestCollectAndReportDoesNotBlockOnSlowProbe(t *testing.T) {
	origTestTCP := testTCP
	defer func() { testTCP = origTestTCP }()

	probeStarted := make(chan struct{}, 1)
	releaseProbe := make(chan struct{})
	testTCP = func(ctx context.Context, host string, port int) (*float64, string, string) {
		select {
		case probeStarted <- struct{}{}:
		default:
		}
		select {
		case <-releaseProbe:
			v := 8.5
			return &v, "ok", ""
		case <-ctx.Done():
			return nil, "timeout", ctx.Err().Error()
		}
	}

	transport := &fakeControlPlane{}
	cfg := Config{
		ServerURL: "https://monitor.example.com",
		NodeID:    "node-1",
		NodeName:  "node-1",
	}
	runner := newAgentRunner(cfg, transport, metrics.NewCollector("node-1", "node-1", "", nil))
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	// Without server-pushed probes, zero local fallback probes run.
	if tests, iv := runner.runtimeCfg.Snapshot(); len(tests) != 0 || iv != DefaultTestInterval {
		t.Fatalf("expected empty initial probes and default interval %v, got tests=%+v iv=%v", DefaultTestInterval, tests, iv)
	}
	runner.applyRemoteConfig(ctx, RemoteConfig{
		Tests: []metrics.NetworkTestConfig{
			{Name: "SlowTCP", Type: "tcp", Host: "1.1.1.1", Port: 443, IntervalSec: 5},
		},
		TestIntervalSec: 5,
	})

	// First tick triggers async probe and must return immediately without waiting for releaseProbe.
	start := time.Now()
	runner.collectAndReport(ctx)
	elapsed := time.Since(start)
	if elapsed > 2*time.Second {
		t.Fatalf("collectAndReport unexpectedly blocked on slow probe: %v", elapsed)
	}

	select {
	case <-probeStarted:
	case <-time.After(2 * time.Second):
		t.Fatalf("expected background probe sweep to start")
	}

	// Release probe and wait for sweep completion.
	close(releaseProbe)
	runner.probeWG.Wait()

	// Next tick attaches the completed probe snapshot.
	runner.collectAndReport(ctx)
	transport.mu.Lock()
	defer transport.mu.Unlock()
	if len(transport.reportedStats) < 2 {
		t.Fatalf("expected at least 2 reported stats, got %d", len(transport.reportedStats))
	}
	second := transport.reportedStats[len(transport.reportedStats)-1]
	if !second.NetworkTestsChanged || len(second.NetworkTests) != 1 || second.NetworkTests[0].Status != "ok" {
		t.Fatalf("expected completed probe results delivered on next tick, got changed=%v tests=%+v", second.NetworkTestsChanged, second.NetworkTests)
	}
}

func TestCollectAndReportAsyncDiskDetailsDeliveryAndAck(t *testing.T) {
	diskStarted := make(chan struct{}, 1)
	releaseDisk := make(chan struct{})
	hours := uint64(1234)
	readBytes := uint64(512000 * 100)
	writeBytes := uint64(512000 * 50)
	var sweepCount int
	var sweepMu sync.Mutex

	transport := &fakeControlPlane{}
	cfg := Config{
		ServerURL: "https://monitor.example.com",
		NodeID:    "node-disk-1",
		NodeName:  "node-disk-1",
	}
	runner := newAgentRunner(cfg, transport, metrics.NewCollector("node-disk-1", "node-disk-1", "", nil))
	runner.collectDiskDetails = func(ctx context.Context) ([]metrics.DiskDevice, string) {
		sweepMu.Lock()
		sweepCount++
		sweepMu.Unlock()
		select {
		case diskStarted <- struct{}{}:
		default:
		}
		select {
		case <-releaseDisk:
			return []metrics.DiskDevice{
				{
					Name:         "nvme0n1",
					Model:        "Samsung 980 PRO",
					Type:         "NVMe",
					System:       true,
					Total:        1_000_000_000_000,
					Used:         200_000_000_000,
					Free:         800_000_000_000,
					UsedPercent:  20,
					PowerOnHours: &hours,
					ReadBytes:    &readBytes,
					WriteBytes:   &writeBytes,
				},
			}, "NVMe"
		case <-ctx.Done():
			return nil, ""
		}
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	// 1st tick starts async disk sweep without blocking; payload omits DiskDetails.
	start := time.Now()
	runner.collectAndReport(ctx)
	if elapsed := time.Since(start); elapsed > 2*time.Second {
		t.Fatalf("collectAndReport unexpectedly blocked on slow disk sweep: %v", elapsed)
	}

	select {
	case <-diskStarted:
	case <-time.After(2 * time.Second):
		t.Fatalf("expected async disk sweep to start on first tick")
	}

	close(releaseDisk)
	runner.diskWG.Wait()

	// Simulate transient ReportStats failure: dirty flag must stay set for retry.
	transport.mu.Lock()
	transport.reportErr = context.DeadlineExceeded
	transport.mu.Unlock()
	runner.collectAndReport(ctx)

	// Restore transport: next tick must deliver DiskDetails and then ack/clear dirty.
	transport.mu.Lock()
	transport.reportErr = nil
	transport.mu.Unlock()
	runner.collectAndReport(ctx)

	// Subsequent normal tick must NOT resend DiskDetails (0 wire overhead).
	runner.collectAndReport(ctx)

	transport.mu.Lock()
	defer transport.mu.Unlock()
	if len(transport.reportedStats) != 3 {
		t.Fatalf("expected 3 successful stats reports, got %d", len(transport.reportedStats))
	}
	first := transport.reportedStats[0]
	if first.DiskDetailsCollected || len(first.DiskDetails) != 0 {
		t.Fatalf("first tick should not carry unfinished disk details: collected=%v len=%d", first.DiskDetailsCollected, len(first.DiskDetails))
	}

	second := transport.reportedStats[1]
	if !second.DiskDetailsCollected || len(second.DiskDetails) != 1 || second.DiskDetailsUpdatedAt <= 0 {
		t.Fatalf("second tick should carry completed disk details: collected=%v updatedAt=%d details=%+v", second.DiskDetailsCollected, second.DiskDetailsUpdatedAt, second.DiskDetails)
	}
	if second.DiskDetails[0].Name != "nvme0n1" || !second.DiskDetails[0].System || second.DiskDetails[0].PowerOnHours == nil || *second.DiskDetails[0].PowerOnHours != 1234 {
		t.Fatalf("unexpected disk details payload: %+v", second.DiskDetails[0])
	}

	third := transport.reportedStats[2]
	if third.DiskDetailsCollected || third.DiskDetails != nil || third.DiskDetailsUpdatedAt != 0 {
		t.Fatalf("third tick after ack should omit disk details: collected=%v updatedAt=%d details=%+v", third.DiskDetailsCollected, third.DiskDetailsUpdatedAt, third.DiskDetails)
	}

	sweepMu.Lock()
	gotSweeps := sweepCount
	sweepMu.Unlock()
	if gotSweeps != 1 {
		t.Fatalf("expected exactly 1 disk sweep within interval, got %d", gotSweeps)
	}
}

func TestAgentRunnerConfigHeartbeatAndDiskLifecycleBehavioral(t *testing.T) {
	ctx := context.Background()

	t.Run("remote config probe replacement/clearing, disk check interval, and deploy capability on wire", func(t *testing.T) {
		origSelf := canSelfUpdate
		defer func() { canSelfUpdate = origSelf }()

		canSelfUpdate = func() bool { return false }
		tp := &fakeControlPlane{}
		cfg := Config{ServerURL: "https://monitor.example.com", NodeID: "n-cfg", NodeName: "n-cfg"}
		runner := newAgentRunner(cfg, tp, metrics.NewCollector("n-cfg", "n-cfg", "", nil))
		runner.collectDiskDetails = nil

		// Empty remote config leaves probes empty (no local fallback).
		runner.applyRemoteConfig(ctx, RemoteConfig{})
		if tests, iv := runner.runtimeCfg.Snapshot(); len(tests) != 0 || iv != DefaultTestInterval {
			t.Fatalf("expected empty probes with default interval, got tests=%+v iv=%v", tests, iv)
		}
		runner.collectAndReport(ctx)

		// Server-pushed probes enforce PublicOnly by default and clear when server removes them.
		runner.applyRemoteConfig(ctx, RemoteConfig{
			TestIntervalSec: 15,
			Tests:           []metrics.NetworkTestConfig{{Name: "CF", Type: "tcp", Host: "1.1.1.1", Port: 443}},
		})
		if tests, iv := runner.runtimeCfg.Snapshot(); len(tests) != 1 || !tests[0].PublicOnly || iv != 15*time.Second {
			t.Fatalf("expected PublicOnly server probe and 15s interval, got tests=%+v iv=%v", tests, iv)
		}
		runner.applyRemoteConfig(ctx, RemoteConfig{})
		if tests, iv := runner.runtimeCfg.Snapshot(); len(tests) != 0 || iv != DefaultTestInterval {
			t.Fatalf("expected probes cleared on empty remote config, got tests=%+v iv=%v", tests, iv)
		}

		// DiskCheckIntervalSec accepts -1/86400/604800/2592000 and normalizes invalid inputs to 604800s.
		for _, tc := range []struct {
			in   int
			want time.Duration
		}{
			{-1, -time.Second},
			{86400, 86400 * time.Second},
			{604800, 604800 * time.Second},
			{2592000, 2592000 * time.Second},
			{-10, 604800 * time.Second},
			{0, 604800 * time.Second},
			{3600, 604800 * time.Second},
		} {
			runner.applyRemoteConfig(ctx, RemoteConfig{DiskCheckIntervalSec: tc.in})
			if got := runner.runtimeCfg.DiskCheckInterval(); got != tc.want {
				t.Fatalf("DiskCheckIntervalSec=%d -> %v, want %v", tc.in, got, tc.want)
			}
		}

		// Verify AgentRemoteUpdate reflects canSelfUpdate on reported wire stats.
		canSelfUpdate = func() bool { return true }
		tp2 := &fakeControlPlane{}
		runner2 := newAgentRunner(cfg, tp2, metrics.NewCollector("n-cfg", "n-cfg", "", nil))
		runner2.collectDiskDetails = nil
		runner2.collectAndReport(ctx)

		tp.mu.Lock()
		gotReports := slices.Clone(tp.reportedStats)
		tp.mu.Unlock()
		if len(gotReports) != 1 || gotReports[0].AgentRemoteUpdate {
			t.Fatalf("unexpected wire reports: %+v", gotReports)
		}
		tp2.mu.Lock()
		defer tp2.mu.Unlock()
		if len(tp2.reportedStats) != 1 || !tp2.reportedStats[0].AgentRemoteUpdate {
			t.Fatalf("expected AgentRemoteUpdate=true when deploy can update, got %+v", tp2.reportedStats)
		}
	})

	t.Run("disabled DiskCheckIntervalSec (-1) completely stops SMART disk details detection and cancels in-flight sweeps", func(t *testing.T) {
		var sweepMu sync.Mutex
		sweeps := 0
		inFlightStarted := make(chan struct{}, 1)
		inFlightCanceled := make(chan struct{}, 1)

		tp := &fakeControlPlane{fetchErr: context.DeadlineExceeded}
		cfg := Config{ServerURL: "https://monitor.example.com", NodeID: "n-smart-off", NodeName: "n-smart-off"}
		runner := newAgentRunner(cfg, tp, metrics.NewCollector("n-smart-off", "n-smart-off", "", nil))
		runner.collectDiskDetails = func(callCtx context.Context) ([]metrics.DiskDevice, string) {
			sweepMu.Lock()
			sweeps++
			cur := sweeps
			sweepMu.Unlock()
			if cur == 1 {
				select {
				case inFlightStarted <- struct{}{}:
				default:
				}
				<-callCtx.Done()
				select {
				case inFlightCanceled <- struct{}{}:
				default:
				}
				return nil, ""
			}
			poh := uint64(321)
			return []metrics.DiskDevice{{Name: "nvme0n1", Model: "Test SSD", Type: "NVMe", System: true, PowerOnHours: &poh}}, "NVMe"
		}

		// 1. Cold-boot transient FetchConfig failure must not run SMART before learning server config.
		runner.syncRemoteConfig(ctx)
		runner.collectAndReport(ctx)
		runner.diskWG.Wait()
		sweepMu.Lock()
		gotSweeps := sweeps
		sweepMu.Unlock()
		if gotSweeps != 0 {
			t.Fatalf("expected 0 SMART sweeps while initial remote config has not loaded, got %d", gotSweeps)
		}

		// 2. Receiving DiskCheckIntervalSec=-1 keeps SMART disabled across multiple ticks.
		tp.mu.Lock()
		tp.fetchErr = nil
		tp.remoteCfg = RemoteConfig{DiskCheckIntervalSec: DisabledDiskCheckIntervalSec}
		tp.mu.Unlock()
		runner.syncRemoteConfig(ctx)
		for range 3 {
			runner.collectAndReport(ctx)
		}
		runner.diskWG.Wait()
		sweepMu.Lock()
		gotSweeps = sweeps
		sweepMu.Unlock()
		if gotSweeps != 0 {
			t.Fatalf("expected 0 SMART sweeps when DiskCheckIntervalSec=-1, got %d", gotSweeps)
		}

		// 3. Re-enabling starts sweep #1; switching back to -1 cancels the in-flight sweep immediately and discards results.
		runner.applyRemoteConfig(ctx, RemoteConfig{DiskCheckIntervalSec: DailyDiskCheckIntervalSec})
		runner.collectAndReport(ctx)
		select {
		case <-inFlightStarted:
		case <-time.After(2 * time.Second):
			t.Fatalf("expected in-flight SMART sweep to start after re-enabling")
		}
		runner.applyRemoteConfig(ctx, RemoteConfig{DiskCheckIntervalSec: DisabledDiskCheckIntervalSec})
		select {
		case <-inFlightCanceled:
		case <-time.After(2 * time.Second):
			t.Fatalf("expected in-flight SMART sweep context to be canceled immediately on disable")
		}
		runner.diskWG.Wait()
		runner.collectAndReport(ctx)
		runner.collectAndReport(ctx)
		runner.diskWG.Wait()
		sweepMu.Lock()
		gotSweeps = sweeps
		sweepMu.Unlock()
		if gotSweeps != 1 {
			t.Fatalf("expected no additional SMART sweeps after disabling, got %d", gotSweeps)
		}
		tp.mu.Lock()
		for i, rep := range tp.reportedStats {
			if rep.DiskDetailsCollected || len(rep.DiskDetails) != 0 {
				t.Fatalf("report %d unexpectedly carried DiskDetails while disabled: %+v", i, rep.DiskDetails)
			}
		}
		tp.mu.Unlock()

		// 4. Re-enabling again immediately runs sweep #2 on the next tick (lastAt was reset on disable).
		runner.applyRemoteConfig(ctx, RemoteConfig{DiskCheckIntervalSec: DailyDiskCheckIntervalSec})
		runner.collectAndReport(ctx)
		runner.diskWG.Wait()
		runner.collectAndReport(ctx)
		sweepMu.Lock()
		gotSweeps = sweeps
		sweepMu.Unlock()
		if gotSweeps != 2 {
			t.Fatalf("expected immediate SMART sweep after re-enabling, got %d", gotSweeps)
		}
		tp.mu.Lock()
		lastRep := tp.reportedStats[len(tp.reportedStats)-1]
		tp.mu.Unlock()
		if !lastRep.DiskDetailsCollected || len(lastRep.DiskDetails) != 1 || lastRep.DiskDetails[0].Name != "nvme0n1" {
			t.Fatalf("expected fresh DiskDetails after re-enabling, got %+v", lastRep.DiskDetails)
		}
	})

	t.Run("static retry on failure, token-refresh disk requeue, empty sweep preservation, and race safety", func(t *testing.T) {
		cp := &reconnectControlPlane{
			expectedNodeID:         "n-life",
			expectedBootstrapToken: "boot-sec",
			activeToken:            "tok-1",
			issuedToken:            "tok-2",
		}
		cfg := Config{ServerURL: "https://monitor.example.com", NodeID: "n-life", NodeName: "n-life", AgentToken: "boot-sec"}
		collector := metrics.NewCollector("n-life", "n-life", "", nil)
		runner := newAgentRunner(cfg, cp, collector)
		runner.agentToken = "tok-1"

		var emptySweep atomic.Bool
		runner.collectDiskDetails = func(context.Context) ([]metrics.DiskDevice, string) {
			if emptySweep.Load() {
				return nil, ""
			}
			return []metrics.DiskDevice{{Name: "nvme0n1", Type: "NVMe", System: true, Total: 500_000_000_000}}, "NVMe"
		}

		// 1. Initial report fails with transient error -> StaticInfo is retried on next successful report alongside DiskDetails.
		tpErr := &fakeControlPlane{reportErr: context.DeadlineExceeded}
		retryRunner := newAgentRunner(cfg, tpErr, metrics.NewCollector("n-life", "n-life", "", nil))
		retryRunner.collectDiskDetails = nil
		retryRunner.collectAndReport(ctx)
		tpErr.mu.Lock()
		tpErr.reportErr = nil
		tpErr.mu.Unlock()
		retryRunner.collectAndReport(ctx)
		tpErr.mu.Lock()
		if len(tpErr.reportedStats) != 1 || !tpErr.reportedStats[0].StaticInfo {
			tpErr.mu.Unlock()
			t.Fatalf("expected StaticInfo retried after transient ReportStats failure, got %+v", tpErr.reportedStats)
		}
		tpErr.mu.Unlock()

		// 2. Deliver initial DiskDetails, confirm steady-state tick has zero overhead, then rotate token:
		// syncRemoteConfig re-auths and requeues StaticInfo + cached DiskDetails on next collectAndReport.
		runner.collectAndReport(ctx)
		runner.diskWG.Wait()
		runner.collectAndReport(ctx) // delivers DiskDetails
		runner.collectAndReport(ctx) // steady state: StaticInfo=false, DiskDetailsCollected=false

		cp.mu.Lock()
		cp.activeToken = "rotated-again"
		cp.issuedToken = "tok-3"
		cp.mu.Unlock()
		runner.syncRemoteConfig(ctx)
		runner.collectAndReport(ctx)

		// 3. Subsequent empty disk sweep + concurrent syncMountedRemoteDiskDetails must not wipe snapshot or race.
		emptySweep.Store(true)
		var wg sync.WaitGroup
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := 0; i < 8; i++ {
				runner.syncMountedRemoteDiskDetails()
			}
		}()
		runner.triggerDiskDetailsSweepIfNeeded(ctx, time.Nanosecond)
		runner.diskWG.Wait()
		wg.Wait()

		// Trigger another token refresh to prove preserved nvme0n1 snapshot is still delivered on wire.
		cp.mu.Lock()
		cp.activeToken = "rotated-third"
		cp.issuedToken = "tok-4"
		cp.mu.Unlock()
		runner.syncRemoteConfig(ctx)
		runner.collectAndReport(ctx)

		cp.mu.Lock()
		defer cp.mu.Unlock()
		if len(cp.reportedStats) != 5 {
			t.Fatalf("expected 5 reported ticks, got %d", len(cp.reportedStats))
		}
		if !cp.reportedStats[0].StaticInfo {
			t.Fatalf("tick 0 expected StaticInfo=true")
		}
		if !cp.reportedStats[1].DiskDetailsCollected || len(cp.reportedStats[1].DiskDetails) != 1 {
			t.Fatalf("tick 1 expected DiskDetails delivered, got %+v", cp.reportedStats[1].DiskDetails)
		}
		if cp.reportedStats[2].DiskDetailsCollected || cp.reportedStats[2].StaticInfo {
			t.Fatalf("tick 2 expected zero-overhead steady tick")
		}
		if !cp.reportedStats[3].StaticInfo || !cp.reportedStats[3].DiskDetailsCollected || len(cp.reportedStats[3].DiskDetails) != 1 {
			t.Fatalf("tick 3 expected token-refresh requeue of StaticInfo and DiskDetails, got static=%v collected=%v", cp.reportedStats[3].StaticInfo, cp.reportedStats[3].DiskDetailsCollected)
		}
		if !cp.reportedStats[4].DiskDetailsCollected || cp.reportedStats[4].DiskDetails[0].Name != "nvme0n1" {
			t.Fatalf("tick 4 expected empty sweep to preserve nvme0n1 snapshot, got %+v", cp.reportedStats[4].DiskDetails)
		}
	})

	t.Run("remote mount reconciliation hot-add, shift, unmount, and remote-only clear", func(t *testing.T) {
		poh := uint64(1200)
		base := []metrics.DiskDevice{{Name: "PhysicalDrive0", Model: "Samsung 990 PRO", Type: "NVMe", System: true, Total: 1e12, PowerOnHours: &poh}}
		z20 := []metrics.DiskDevice{{Name: "Z:", Model: "115 · NTFS", Type: "Cloud", Total: 1e13, Used: 2e12, Free: 8e12, UsedPercent: 20}}
		z35 := []metrics.DiskDevice{{Name: "Z:", Model: "115 · NTFS", Type: "Cloud", Total: 1e13, Used: 3.5e12, Free: 6.5e12, UsedPercent: 35}}

		if _, changed := reconcileDiskDetailsWithRemoteMounts(base, nil); changed {
			t.Fatalf("expected no change with no remote mounts")
		}
		added, changed := reconcileDiskDetailsWithRemoteMounts(base, z20)
		if !changed || len(added) != 2 || added[0].PowerOnHours == nil || *added[0].PowerOnHours != 1200 || added[1].Name != "Z:" {
			t.Fatalf("hot-add mismatch: changed=%v devs=%+v", changed, added)
		}
		if _, same := reconcileDiskDetailsWithRemoteMounts(added, z20); same {
			t.Fatalf("expected idempotent unchanged on identical mounts")
		}
		refreshed, shift := reconcileDiskDetailsWithRemoteMounts(added, z35)
		if !shift || refreshed[1].Used != 3.5e12 {
			t.Fatalf("usage shift mismatch: changed=%v devs=%+v", shift, refreshed)
		}
		removed, unm := reconcileDiskDetailsWithRemoteMounts(refreshed, nil)
		if !unm || len(removed) != 1 || removed[0].Name != "PhysicalDrive0" {
			t.Fatalf("unmount mismatch: changed=%v devs=%+v", unm, removed)
		}
		if fromEmpty, ok := reconcileDiskDetailsWithRemoteMounts(nil, z20); !ok || len(fromEmpty) != 1 || fromEmpty[0].Name != "Z:" {
			t.Fatalf("empty snapshot adopt mismatch: ok=%v devs=%+v", ok, fromEmpty)
		}
		if cleared, ok := reconcileDiskDetailsWithRemoteMounts(z20, nil); !ok || len(cleared) != 0 {
			t.Fatalf("remote-only host clear mismatch: ok=%v devs=%+v", ok, cleared)
		}
	})
}

func TestRemoteUpdateAllowedOverHTTPControlPlane(t *testing.T) {
	origCanSelfUpdate := canSelfUpdate
	origApplyAsset := applyBinaryReleaseAsset
	origRestart := restartSelf
	defer func() {
		canSelfUpdate = origCanSelfUpdate
		applyBinaryReleaseAsset = origApplyAsset
		restartSelf = origRestart
	}()

	canSelfUpdate = func() bool { return true }

	httpCfg := Config{
		ServerURL:    "http://127.0.0.1:25012",
		NodeID:       "node-http-update",
		NodeName:     "node-http-update",
		AgentVersion: "v1.0.0",
	}

	if !remoteUpdateCapableForConfig(httpCfg) {
		t.Fatalf("expected remoteUpdateCapableForConfig=true for http:// ServerURL when DisableUpdate=false")
	}

	disabledCfg := httpCfg
	disabledCfg.DisableUpdate = true
	if remoteUpdateCapableForConfig(disabledCfg) {
		t.Fatalf("expected remoteUpdateCapableForConfig=false when DisableUpdate=true")
	}

	transport := &fakeControlPlane{}
	runner := newAgentRunner(httpCfg, transport, metrics.NewCollector(httpCfg.NodeID, httpCfg.NodeName, "", nil))
	runner.collectDiskDetails = nil
	if !runner.updateCapable {
		t.Fatalf("expected runner.updateCapable=true for http:// ServerURL")
	}
	runner.collectAndReport(context.Background())

	transport.mu.Lock()
	if len(transport.reportedStats) != 1 {
		transport.mu.Unlock()
		t.Fatalf("expected 1 reported stats sample, got %d", len(transport.reportedStats))
	}
	reported := transport.reportedStats[0]
	transport.mu.Unlock()
	if !reported.AgentRemoteUpdate || reported.AgentUpdateInsecure {
		t.Fatalf("expected AgentRemoteUpdate=true and AgentUpdateInsecure=false over http://, got remote=%v insecure=%v", reported.AgentRemoteUpdate, reported.AgentUpdateInsecure)
	}

	applied := 0
	restarted := 0
	applyBinaryReleaseAsset = func(_ context.Context, currentVersion, targetVersion, downloadURL, checksumURL string) error {
		applied++
		return nil
	}
	restartSelf = func() error {
		restarted++
		return nil
	}

	var states []string
	report := func(_ context.Context, _ string, state, version, message string) error {
		states = append(states, state)
		return nil
	}

	err := maybeApplyRemoteUpdate(
		context.Background(),
		report,
		httpCfg,
		&RemoteUpdateInstruction{
			ID:          "upd-http-1",
			Version:     "v1.0.1",
			DownloadURL: "https://github.com/example/repo/releases/download/v1.0.1/agent",
			ChecksumURL: "https://github.com/example/repo/releases/download/v1.0.1/SHA256SUMS",
		},
	)
	if err != nil {
		t.Fatalf("expected maybeApplyRemoteUpdate to succeed over http://, got %v", err)
	}
	if applied != 1 || restarted != 1 {
		t.Fatalf("expected apply=1 restart=1 over http://, got apply=%d restart=%d", applied, restarted)
	}
	if !slices.Equal(states, []string{"updating", "restarting"}) {
		t.Fatalf("expected [updating restarting] states, got %v", states)
	}

	// DisableUpdate must still reject remote updates over http://.
	states = nil
	if err := maybeApplyRemoteUpdate(
		context.Background(),
		report,
		disabledCfg,
		&RemoteUpdateInstruction{ID: "upd-http-disabled", Version: "v1.0.2"},
	); err != nil {
		t.Fatalf("unexpected error reporting disabled update: %v", err)
	}
	if !slices.Equal(states, []string{"failed"}) {
		t.Fatalf("expected [failed] state when DisableUpdate=true, got %v", states)
	}
}

func TestApplyBinarySelfUpdateRestoresBackupAndReportsFailedOnRestartError(t *testing.T) {
	origCanSelfUpdate := canSelfUpdate
	origApplyAsset := applyBinaryReleaseAsset
	origRestart := restartSelf
	origRestore := restoreExecutableBackup
	defer func() {
		canSelfUpdate = origCanSelfUpdate
		applyBinaryReleaseAsset = origApplyAsset
		restartSelf = origRestart
		restoreExecutableBackup = origRestore
	}()

	canSelfUpdate = func() bool { return true }
	applyBinaryReleaseAsset = func(context.Context, string, string, string, string) error {
		return nil
	}
	wantErr := errors.New("exec format error")
	restartSelf = func() error { return wantErr }
	restored := 0
	restoreExecutableBackup = func() error {
		restored++
		return nil
	}

	type reportedState struct {
		state   string
		version string
		message string
	}
	var states []reportedState
	report := func(_ context.Context, _ string, state, version, message string) error {
		states = append(states, reportedState{state: state, version: version, message: message})
		return nil
	}

	err := applyBinarySelfUpdate(
		context.Background(),
		report,
		&RemoteUpdateInstruction{ID: "upd-restart-fail", Version: "v1.2.3"},
		"v1.2.2",
		"v1.2.3",
	)
	if !errors.Is(err, wantErr) {
		t.Fatalf("expected restart error %v, got %v", wantErr, err)
	}
	if restored != 1 {
		t.Fatalf("expected RestoreExecutableBackup called once, got %d", restored)
	}
	if len(states) != 3 || states[0].state != "updating" || states[1].state != "restarting" || states[2].state != "failed" || states[2].message != wantErr.Error() {
		t.Fatalf("unexpected reported update states: %+v", states)
	}
}

func TestControlPlaneTransportSubpathAndDefaultsBehavioral(t *testing.T) {
	var seenPath atomic.Value
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seenPath.Store(r.URL.Path)
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"status": "ok", "refresh_config": false})
	}))
	defer srv.Close()

	transport := newControlPlaneTransportWithOptions(
		Config{ServerURL: srv.URL + "/subpath", NodeID: "n1"},
		srv.Client(),
		grpcTransportOptions{fallbackBackoff: time.Minute, dialTimeout: time.Second, callTimeout: time.Second},
	)
	defer transport.Close()
	if _, err := transport.ReportStats(context.Background(), metrics.NodeStats{NodeID: "n1"}, "tok"); err != nil {
		t.Fatalf("subpath HTTP ingest failed: %v", err)
	}
	if got, _ := seenPath.Load().(string); got != "/subpath/api/v1/ingest" {
		t.Fatalf("expected subpath ingest to bypass gRPC and POST /subpath/api/v1/ingest, got %q", got)
	}
	for _, tc := range []struct {
		raw, want string
		secure    bool
	}{
		{"https://monitor.example.com", "monitor.example.com:443", true},
		{"https://monitor.example.com/", "monitor.example.com:443", true},
		{"https://monitor.example.com/subpath", "", false},
		{"http://127.0.0.1", "127.0.0.1:80", false},
		{"https://[::1]", "[::1]:443", true},
	} {
		if target, secure, err := parseGRPCTarget(tc.raw); err != nil || target != tc.want || secure != tc.secure {
			t.Fatalf("parseGRPCTarget(%q) = (%q, %v, %v), want (%q, %v, nil)", tc.raw, target, secure, err, tc.want, tc.secure)
		}
	}
}

type stubAgentRPCServer struct {
	agentrpc.AgentServiceServer
	failGRPC  atomic.Bool
	grpcCalls atomic.Int32
}

func (s *stubAgentRPCServer) ReportStats(_ context.Context, _ *agentrpc.ReportStatsRequest) (*agentrpc.ReportStatsResponse, error) {
	s.grpcCalls.Add(1)
	if s.failGRPC.Load() {
		return nil, status.Error(codes.Unavailable, "transient grpc outage")
	}
	return &agentrpc.ReportStatsResponse{Status: "ok"}, nil
}

func TestControlPlaneTransportFallbackAndPeriodicGRPCRecovery(t *testing.T) {
	rpcStub := &stubAgentRPCServer{}
	grpcSrv := grpc.NewServer(grpc.ForceServerCodec(agentrpc.GobCodec{}))
	agentrpc.RegisterAgentServiceServer(grpcSrv, rpcStub)
	defer grpcSrv.Stop()

	var httpCalls atomic.Int32
	httpMux := http.NewServeMux()
	httpMux.HandleFunc("/api/v1/ingest", func(w http.ResponseWriter, r *http.Request) {
		httpCalls.Add(1)
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"status": "ok", "refresh_config": false})
	})

	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.ProtoMajor == 2 && strings.HasPrefix(strings.ToLower(r.Header.Get("Content-Type")), "application/grpc") {
			grpcSrv.ServeHTTP(w, r)
			return
		}
		httpMux.ServeHTTP(w, r)
	})

	srv := httptest.NewUnstartedServer(handler)
	protos := new(http.Protocols)
	protos.SetHTTP1(true)
	protos.SetUnencryptedHTTP2(true)
	srv.Config.Protocols = protos
	srv.Start()
	defer srv.Close()

	transport := newControlPlaneTransportWithOptions(
		Config{ServerURL: srv.URL, NodeID: "n1"},
		srv.Client(),
		grpcTransportOptions{
			fallbackBackoff: 80 * time.Millisecond,
			dialTimeout:     time.Second,
			callTimeout:     time.Second,
		},
	)
	defer transport.Close()

	sample := metrics.NodeStats{NodeID: "n1"}
	// 1. Initial call uses gRPC.
	if _, err := transport.ReportStats(context.Background(), sample, "tok"); err != nil {
		t.Fatalf("initial gRPC call failed: %v", err)
	}
	if rpcStub.grpcCalls.Load() != 1 || httpCalls.Load() != 0 {
		t.Fatalf("expected initial call on gRPC only, got grpc=%d http=%d", rpcStub.grpcCalls.Load(), httpCalls.Load())
	}

	// 2. Transient gRPC outage falls back to HTTP and enters backoff.
	rpcStub.failGRPC.Store(true)
	if _, err := transport.ReportStats(context.Background(), sample, "tok"); err != nil {
		t.Fatalf("fallback HTTP call failed: %v", err)
	}
	if httpCalls.Load() != 1 {
		t.Fatalf("expected 1 HTTP fallback call, got %d", httpCalls.Load())
	}

	// 3. During backoff window, calls go straight to HTTP without hitting gRPC again.
	beforeBackoffGRPC := rpcStub.grpcCalls.Load()
	if _, err := transport.ReportStats(context.Background(), sample, "tok"); err != nil {
		t.Fatalf("HTTP call during backoff failed: %v", err)
	}
	if rpcStub.grpcCalls.Load() != beforeBackoffGRPC || httpCalls.Load() != 2 {
		t.Fatalf("expected call during backoff to stay on HTTP, got grpc=%d http=%d", rpcStub.grpcCalls.Load(), httpCalls.Load())
	}

	// 4. After backoff expires and gRPC is healthy again, transport recovers to gRPC.
	rpcStub.failGRPC.Store(false)
	time.Sleep(110 * time.Millisecond)
	if _, err := transport.ReportStats(context.Background(), sample, "tok"); err != nil {
		t.Fatalf("recovered gRPC call failed: %v", err)
	}
	if rpcStub.grpcCalls.Load() != beforeBackoffGRPC+1 || httpCalls.Load() != 2 {
		t.Fatalf("expected periodic recovery back to gRPC, got grpc=%d http=%d", rpcStub.grpcCalls.Load(), httpCalls.Load())
	}

	// 5. Cancelled parent context must not falsely disable gRPC or hit HTTP.
	canceledCtx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := transport.ReportStats(canceledCtx, sample, "tok"); err == nil {
		t.Fatalf("expected error on canceled context")
	}
	if httpCalls.Load() != 2 {
		t.Fatalf("canceled context should not trigger HTTP fallback, got http=%d", httpCalls.Load())
	}
}

func TestControlPlaneTransportHTTP1OnlyFailsFast(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"status": "ok", "refresh_config": false})
	}))
	defer srv.Close()

	transport := newControlPlaneTransportWithOptions(
		Config{ServerURL: srv.URL, NodeID: "n1"},
		srv.Client(),
		grpcTransportOptions{
			fallbackBackoff: time.Minute,
			dialTimeout:     4 * time.Second,
			callTimeout:     4 * time.Second,
		},
	)
	defer transport.Close()

	start := time.Now()
	if _, err := transport.ReportStats(context.Background(), metrics.NodeStats{NodeID: "n1"}, "tok"); err != nil {
		t.Fatalf("expected HTTP/1.1 fallback to succeed, got %v", err)
	}
	if elapsed := time.Since(start); elapsed > 2*time.Second {
		t.Fatalf("expected fast fallback on HTTP/1.1-only server (no 4s WaitForReady stall), took %v", elapsed)
	}
}

func TestReadStableHostFingerprintStabilityAndSymlinkConfinement(t *testing.T) {
	root := t.TempDir()
	mustWrite := func(rel, content string) {
		t.Helper()
		full := filepath.Join(root, rel)
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	mustWrite("etc/machine-id", "a1b2c3d4e5f60718293a4b5c6d7e8f90\n")
	mustWrite("etc/hostname", "host-a\n")
	id1, err := resolveStableDockerNodeID(root)
	if err != nil {
		t.Fatalf("resolveStableDockerNodeID failed: %v", err)
	}

	// Renaming hostname or toggling root-only DMI visibility (e.g. enabling SMART) must NOT change node ID.
	mustWrite("etc/hostname", "host-renamed\n")
	mustWrite("sys/class/dmi/id/product_uuid", "11111111-2222-3333-4444-555555555555\n")
	mustWrite("sys/class/dmi/id/product_serial", "SN-123456\n")
	id2, err := resolveStableDockerNodeID(root)
	if err != nil {
		t.Fatalf("resolveStableDockerNodeID after changes failed: %v", err)
	}
	if id1 != id2 {
		t.Fatalf("expected stable Docker node ID across hostname/DMI changes: %q != %q", id1, id2)
	}

	// Absolute symlink /host/var/lib/dbus/machine-id -> /etc/machine-id must stay confined inside hostRoot.
	rootSymlink := t.TempDir()
	if err := os.MkdirAll(filepath.Join(rootSymlink, "etc"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(rootSymlink, "var/lib/dbus"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(rootSymlink, "etc/target-mid"), []byte("1234567890abcdef1234567890abcdef\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("/etc/target-mid", filepath.Join(rootSymlink, "var/lib/dbus/machine-id")); err != nil {
		t.Fatal(err)
	}
	fp, err := readStableHostFingerprint(rootSymlink)
	if err != nil || fp != "machine-id=1234567890abcdef1234567890abcdef" {
		t.Fatalf("expected confined symlink resolution inside hostRoot, got fp=%q err=%v", fp, err)
	}

	// Placeholder DMI values and generic localhost must be rejected with os.ErrNotExist.
	rootPlaceholder := t.TempDir()
	for rel, content := range map[string]string{
		"etc/machine-id":                  "uninitialized\n",
		"sys/class/dmi/id/product_uuid":   "00000000-0000-0000-0000-000000000000\n",
		"sys/class/dmi/id/product_serial": "To be filled by O.E.M.\n",
		"sys/class/dmi/id/board_serial":   "Default string\n",
		"etc/hostname":                    "localhost\n",
	} {
		full := filepath.Join(rootPlaceholder, rel)
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := readStableHostFingerprint(rootPlaceholder); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expected os.ErrNotExist for placeholder-only hostRoot, got %v", err)
	}
}

func TestProbeCandidatesStopOnExpiredBudgetAndValidateSSRFEdges(t *testing.T) {
	origICMPRound := icmpRoundTimeout
	origTCPRound := tcpRoundTimeout
	defer func() {
		icmpRoundTimeout = origICMPRound
		tcpRoundTimeout = origTCPRound
	}()
	icmpRoundTimeout = 60 * time.Millisecond
	tcpRoundTimeout = 60 * time.Millisecond

	icmpCalls := 0
	_, loss, st, _ := probeICMPCandidates(context.Background(), []string{"1.1.1.1", "1.0.0.1"}, func(ctx context.Context, host string) (*float64, float64, string, string) {
		icmpCalls++
		<-ctx.Done()
		return nil, 100, "timeout", ctx.Err().Error()
	})
	if icmpCalls != 1 || st != "timeout" || loss != 100 {
		t.Fatalf("expected ICMP probe to stop after round budget expired with timeout/100, got calls=%d status=%q loss=%.1f", icmpCalls, st, loss)
	}

	tcpCalls := 0
	_, tcpSt, _ := probeTCPCandidates(context.Background(), []string{"1.1.1.1", "1.0.0.1"}, 443, func(ctx context.Context, host string, port int) (*float64, string, string) {
		tcpCalls++
		<-ctx.Done()
		return nil, "timeout", ctx.Err().Error()
	})
	if tcpCalls != 1 || tcpSt != "timeout" {
		t.Fatalf("expected TCP probe to stop after round budget expired with timeout, got calls=%d status=%q", tcpCalls, tcpSt)
	}

	// Trailing-dot loopback IP literal must be rejected without calling DNS.
	dnsCalled := false
	if _, err := resolvePublicProbeHostWithResolver(context.Background(), "127.0.0.1.", func(context.Context, string) ([]net.IP, error) {
		dnsCalled = true
		return []net.IP{net.ParseIP("1.1.1.1")}, nil
	}); err == nil || dnsCalled {
		t.Fatalf("expected trailing-dot loopback IP rejected without DNS call, err=%v dnsCalled=%v", err, dnsCalled)
	}

	// Private IP appearing after maxProbeCandidates (5th IP) must still reject the mixed record set.
	if _, err := resolvePublicProbeHostWithResolver(context.Background(), "mixed.example.com", func(context.Context, string) ([]net.IP, error) {
		return []net.IP{
			net.ParseIP("1.1.1.1"),
			net.ParseIP("1.0.0.1"),
			net.ParseIP("8.8.8.8"),
			net.ParseIP("8.8.4.4"),
			net.ParseIP("10.0.0.1"),
		}, nil
	}); err == nil {
		t.Fatalf("expected mixed public+private DNS answer rejected even beyond maxProbeCandidates")
	}

	// Uppercase TCP type normalization & invalid port / unknown type validation.
	res := runSingleNetworkTest(
		context.Background(),
		metrics.NetworkTestConfig{Name: "UpperTCP", Type: "TCP", Host: "1.1.1.1", Port: 443},
		time.Now,
		func(_ context.Context, host string, port int) (*float64, string, string) {
			v := 5.0
			return &v, "ok", ""
		},
		nil,
	)
	if res.Status != "ok" || res.Type != "tcp" || res.Port != 443 {
		t.Fatalf("expected uppercase TCP normalized and probed, got %+v", res)
	}

	badPort := runSingleNetworkTest(
		context.Background(),
		metrics.NetworkTestConfig{Name: "BadPort", Type: "tcp", Host: "1.1.1.1", Port: 70000},
		time.Now, nil, nil,
	)
	if badPort.Status != "error" || badPort.Error == "" {
		t.Fatalf("expected invalid port rejected, got %+v", badPort)
	}

	badType := runSingleNetworkTest(
		context.Background(),
		metrics.NetworkTestConfig{Name: "BadType", Type: "http", Host: "1.1.1.1"},
		time.Now, nil, nil,
	)
	if badType.Status != "error" || badType.Error == "" {
		t.Fatalf("expected unsupported probe type rejected, got %+v", badType)
	}
}

func TestResolveOrCreateNodeIDValidationAndStatelessResolution(t *testing.T) {
	invalidIDs := []struct {
		name string
		val  string
	}{
		{name: "parent traversal", val: "../bad"},
		{name: "forward slash", val: "a/b"},
		{name: "backslash", val: `a\b`},
		{name: "dot", val: "."},
		{name: "dotdot", val: ".."},
		{name: "leading slash", val: "/abs-node"},
		{name: "leading backslash", val: `\abs-node`},
		{name: "null control char", val: "bad\x00id"},
		{name: "newline control char", val: "bad\nid"},
		{name: "tab control char", val: "bad\tid"},
		{name: "del control char", val: "bad\x7fid"},
		{name: "over 128 bytes ascii", val: strings.Repeat("a", 129)},
		{name: "over 128 bytes utf8", val: strings.Repeat("中", 43)},
	}

	t.Run("validateNodeID accepts valid IDs and rejects empty", func(t *testing.T) {
		for _, valid := range []struct {
			raw  string
			want string
		}{
			{raw: "550e8400-e29b-41d4-a716-446655440000", want: "550e8400-e29b-41d4-a716-446655440000"},
			{raw: "  prod-web-01.example.com  ", want: "prod-web-01.example.com"},
			{raw: strings.Repeat("a", 128), want: strings.Repeat("a", 128)},
			{raw: "节点-01", want: "节点-01"},
		} {
			got, err := validateNodeID(valid.raw)
			if err != nil || got != valid.want {
				t.Fatalf("validateNodeID(%q) = (%q, %v), want (%q, nil)", valid.raw, got, err, valid.want)
			}
		}
		for _, empty := range []string{"", "   \t\r\n"} {
			if _, err := validateNodeID(empty); !errors.Is(err, os.ErrInvalid) {
				t.Fatalf("validateNodeID(%q) expected os.ErrInvalid, got %v", empty, err)
			}
		}
	})

	t.Run("invalid Explicit fails fast", func(t *testing.T) {
		for _, tc := range invalidIDs {
			t.Run(tc.name, func(t *testing.T) {
				if _, err := ResolveOrCreateNodeIDWithOptions(NodeIDOptions{
					Explicit: tc.val,
				}); !errors.Is(err, os.ErrInvalid) {
					t.Fatalf("Explicit=%q expected os.ErrInvalid, got %v", tc.val, err)
				}
			})
		}
	})

	t.Run("default stateless resolution never creates or touches home dotfiles", func(t *testing.T) {
		tempHome := t.TempDir()
		t.Setenv("HOME", tempHome)
		t.Setenv("USERPROFILE", tempHome)
		t.Setenv("VITALS_STATE_DIR", filepath.Join(tempHome, "state"))
		t.Setenv("XDG_STATE_HOME", filepath.Join(tempHome, "xdg"))

		first, err := ResolveOrCreateNodeIDWithOptions(NodeIDOptions{})
		if err != nil || first == "" {
			t.Fatalf("ResolveOrCreateNodeIDWithOptions failed: id=%q err=%v", first, err)
		}
		if _, valErr := validateNodeID(first); valErr != nil {
			t.Fatalf("resolved node ID %q failed validation: %v", first, valErr)
		}
		second, err := ResolveOrCreateNodeIDWithOptions(NodeIDOptions{})
		if err != nil || second != first {
			t.Fatalf("expected deterministic node ID %q across repeated calls, got %q err=%v", first, second, err)
		}
		entries, err := os.ReadDir(tempHome)
		if err != nil {
			t.Fatalf("ReadDir(tempHome): %v", err)
		}
		if len(entries) != 0 {
			t.Fatalf("expected ZERO files or directories created in HOME, found %d entries", len(entries))
		}
	})
}

type reconnectRegisterCall struct {
	nodeID         string
	bootstrapToken string
}

type reconnectControlPlane struct {
	mu                     sync.Mutex
	expectedNodeID         string
	expectedBootstrapToken string
	activeToken            string
	issuedToken            string
	useHTTP401             bool
	registerCalls          []reconnectRegisterCall
	fetchTokens            []string
	reportTokens           []string
	reportedStats          []metrics.NodeStats
}

func (c *reconnectControlPlane) unauthorizedErr() error {
	if c.useHTTP401 {
		return &agentAPIStatusError{
			operation:  "ingest",
			statusCode: http.StatusUnauthorized,
			message:    "invalid agent token",
		}
	}
	return status.Error(codes.Unauthenticated, "invalid agent token")
}

func (c *reconnectControlPlane) RegisterNodeToken(_ context.Context, nodeID, bootstrapToken string) (string, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.registerCalls = append(c.registerCalls, reconnectRegisterCall{
		nodeID:         nodeID,
		bootstrapToken: bootstrapToken,
	})
	if nodeID != c.expectedNodeID || bootstrapToken != c.expectedBootstrapToken {
		return "", c.unauthorizedErr()
	}
	c.activeToken = c.issuedToken
	return c.issuedToken, nil
}

func (c *reconnectControlPlane) FetchConfig(_ context.Context, nodeID, token string) (RemoteConfig, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.fetchTokens = append(c.fetchTokens, token)
	if nodeID != c.expectedNodeID || token != c.activeToken {
		return RemoteConfig{}, c.unauthorizedErr()
	}
	return RemoteConfig{TestIntervalSec: 10}, nil
}

func (c *reconnectControlPlane) ReportStats(_ context.Context, stats metrics.NodeStats, token string) (bool, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.reportTokens = append(c.reportTokens, token)
	if stats.NodeID != c.expectedNodeID || token != c.activeToken {
		return false, c.unauthorizedErr()
	}
	c.reportedStats = append(c.reportedStats, stats)
	return false, nil
}

func (c *reconnectControlPlane) ReportUpdate(context.Context, string, string, string, string, string, string) error {
	return nil
}

func (c *reconnectControlPlane) Close() error { return nil }

func TestAgentRunnerReconnectReregistersInMemory(t *testing.T) {
	const (
		existingNodeID = "550e8400-e29b-41d4-a716-446655440000"
		bootstrapToken = "bootstrap-cluster-secret"
	)

	t.Run("bootstrap registers dedicated token in memory", func(t *testing.T) {
		cp := &reconnectControlPlane{
			expectedNodeID:         existingNodeID,
			expectedBootstrapToken: bootstrapToken,
			issuedToken:            "dedicated-token-fresh-1",
		}
		cfg := Config{
			ServerURL:  "https://monitor.example.com",
			NodeID:     existingNodeID,
			NodeName:   "reinstalled-host",
			AgentToken: bootstrapToken,
		}
		runner := newAgentRunner(cfg, cp, metrics.NewCollector(existingNodeID, "reinstalled-host", "", nil))
		runner.collectDiskDetails = nil
		ctx := context.Background()

		runner.bootstrapToken(ctx)
		if runner.agentToken != "dedicated-token-fresh-1" {
			t.Fatalf("expected dedicated token on bootstrap, got token=%q", runner.agentToken)
		}

		runner.syncRemoteConfig(ctx)
		runner.collectAndReport(ctx)

		cp.mu.Lock()
		defer cp.mu.Unlock()
		if len(cp.registerCalls) != 1 || cp.registerCalls[0].nodeID != existingNodeID || cp.registerCalls[0].bootstrapToken != bootstrapToken {
			t.Fatalf("unexpected register calls: %+v", cp.registerCalls)
		}
		if len(cp.fetchTokens) != 1 || cp.fetchTokens[0] != "dedicated-token-fresh-1" {
			t.Fatalf("expected FetchConfig with dedicated token, got %+v", cp.fetchTokens)
		}
		if len(cp.reportedStats) != 1 || cp.reportedStats[0].NodeID != existingNodeID {
			t.Fatalf("expected stats reported under existing NodeID %q, got %+v", existingNodeID, cp.reportedStats)
		}
	})

	t.Run("stale memory token re-registers on unauthorized FetchConfig", func(t *testing.T) {
		cp := &reconnectControlPlane{
			expectedNodeID:         existingNodeID,
			expectedBootstrapToken: bootstrapToken,
			activeToken:            "server-previous-rotated-token",
			issuedToken:            "dedicated-token-fresh-2",
		}
		cfg := Config{
			ServerURL:  "https://monitor.example.com",
			NodeID:     existingNodeID,
			NodeName:   "reinstalled-host",
			AgentToken: bootstrapToken,
		}
		runner := newAgentRunner(cfg, cp, metrics.NewCollector(existingNodeID, "reinstalled-host", "", nil))
		runner.collectDiskDetails = nil
		runner.agentToken = "stale-dedicated-token"
		ctx := context.Background()

		runner.syncRemoteConfig(ctx)
		if runner.agentToken != "dedicated-token-fresh-2" {
			t.Fatalf("expected re-registered dedicated token after unauthorized FetchConfig, got token=%q", runner.agentToken)
		}

		runner.collectAndReport(ctx)

		cp.mu.Lock()
		defer cp.mu.Unlock()
		if len(cp.registerCalls) != 1 || cp.registerCalls[0].nodeID != existingNodeID || cp.registerCalls[0].bootstrapToken != bootstrapToken {
			t.Fatalf("unexpected register calls: %+v", cp.registerCalls)
		}
		if !slices.Equal(cp.fetchTokens, []string{"stale-dedicated-token", "dedicated-token-fresh-2"}) {
			t.Fatalf("expected FetchConfig retry after re-register, got tokens=%+v", cp.fetchTokens)
		}
		if len(cp.reportedStats) != 1 || cp.reportedStats[0].NodeID != existingNodeID {
			t.Fatalf("expected ReportStats under existing NodeID %q, got %+v", existingNodeID, cp.reportedStats)
		}
	})

	t.Run("stale memory token re-registers on HTTP 401 ReportStats", func(t *testing.T) {
		cp := &reconnectControlPlane{
			expectedNodeID:         existingNodeID,
			expectedBootstrapToken: bootstrapToken,
			activeToken:            "server-previous-rotated-token",
			issuedToken:            "dedicated-token-fresh-3",
			useHTTP401:             true,
		}
		cfg := Config{
			ServerURL:  "https://monitor.example.com",
			NodeID:     existingNodeID,
			NodeName:   "reinstalled-host",
			AgentToken: bootstrapToken,
		}
		runner := newAgentRunner(cfg, cp, metrics.NewCollector(existingNodeID, "reinstalled-host", "", nil))
		runner.collectDiskDetails = nil
		runner.agentToken = "stale-dedicated-token"
		ctx := context.Background()

		runner.collectAndReport(ctx)

		if runner.agentToken != "dedicated-token-fresh-3" {
			t.Fatalf("expected re-registered dedicated token after HTTP 401 ReportStats, got token=%q", runner.agentToken)
		}

		cp.mu.Lock()
		defer cp.mu.Unlock()
		if len(cp.registerCalls) != 1 || cp.registerCalls[0].nodeID != existingNodeID || cp.registerCalls[0].bootstrapToken != bootstrapToken {
			t.Fatalf("unexpected register calls: %+v", cp.registerCalls)
		}
		if !slices.Equal(cp.reportTokens, []string{"stale-dedicated-token", "dedicated-token-fresh-3"}) {
			t.Fatalf("expected ReportStats retry after re-register, got tokens=%+v", cp.reportTokens)
		}
		if len(cp.reportedStats) != 1 || cp.reportedStats[0].NodeID != existingNodeID {
			t.Fatalf("expected ReportStats under existing NodeID %q, got %+v", existingNodeID, cp.reportedStats)
		}
	})
}

type coldBootControlPlane struct {
	mu             sync.Mutex
	serverUp       bool
	registerErr    error
	registerCalls  int
	fetchCalls     int
	reportCalls    int
	issuedToken    string
	activeToken    string
	expectedNodeID string
	remoteInterval int
}

func (c *coldBootControlPlane) RegisterNodeToken(_ context.Context, nodeID, _ string) (string, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.registerCalls++
	if c.registerErr != nil {
		return "", c.registerErr
	}
	if !c.serverUp {
		return "", status.Error(codes.Unavailable, "connection refused")
	}
	c.activeToken = c.issuedToken
	return c.issuedToken, nil
}

func (c *coldBootControlPlane) FetchConfig(_ context.Context, nodeID, token string) (RemoteConfig, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.fetchCalls++
	if !c.serverUp {
		return RemoteConfig{}, status.Error(codes.Unavailable, "connection refused")
	}
	if nodeID != c.expectedNodeID || token != c.activeToken {
		return RemoteConfig{}, status.Error(codes.Unauthenticated, "invalid agent token")
	}
	return RemoteConfig{TestIntervalSec: c.remoteInterval}, nil
}

func (c *coldBootControlPlane) ReportStats(_ context.Context, stats metrics.NodeStats, token string) (bool, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.reportCalls++
	if !c.serverUp {
		return false, status.Error(codes.Unavailable, "connection refused")
	}
	if stats.NodeID != c.expectedNodeID || token != c.activeToken {
		return false, status.Error(codes.Unauthenticated, "invalid agent token")
	}
	return false, nil
}

func (c *coldBootControlPlane) ReportUpdate(context.Context, string, string, string, string, string, string) error {
	return nil
}

func (c *coldBootControlPlane) Close() error { return nil }

func TestAgentColdBootTransientRegisterBackoffAndConfigRecovery(t *testing.T) {
	const nodeID = "cold-boot-node-1"
	cp := &coldBootControlPlane{
		serverUp:       false,
		issuedToken:    "dedicated-cold-boot-token",
		expectedNodeID: nodeID,
		remoteInterval: 25,
	}
	cfg := Config{
		ServerURL:  "http://127.0.0.1:25012",
		NodeID:     nodeID,
		NodeName:   nodeID,
		AgentToken: "bootstrap-secret",
	}
	runner := newAgentRunner(cfg, cp, metrics.NewCollector(nodeID, nodeID, "", nil))
	runner.collectDiskDetails = nil
	ctx := context.Background()

	// 1. Server unreachable during cold boot -> short 2s transient backoff, configSyncNeeded marked true.
	runner.bootstrapToken(ctx)
	if runner.registerBackoff != agentTokenRegisterMinRetryInterval {
		t.Fatalf("expected transient register backoff=%s, got %s", agentTokenRegisterMinRetryInterval, runner.registerBackoff)
	}
	runner.syncRemoteConfig(ctx)
	if !runner.configSyncNeeded {
		t.Fatalf("expected configSyncNeeded=true after failed initial syncRemoteConfig")
	}

	// 2. Repeated transient failure doubles backoff (2s -> 4s), still << 30s.
	runner.nextRegisterAttempt = time.Now().Add(-time.Second)
	if runner.registerAgentToken(ctx, "retry") {
		t.Fatalf("expected register to fail while server is down")
	}
	if runner.registerBackoff != 2*agentTokenRegisterMinRetryInterval {
		t.Fatalf("expected doubled transient register backoff=%s, got %s", 2*agentTokenRegisterMinRetryInterval, runner.registerBackoff)
	}

	// 3. Explicit 401 / 429 rejection enforces full 30s cooldown to protect server rate limits.
	cp.registerErr = &agentAPIStatusError{statusCode: http.StatusTooManyRequests, operation: "register", message: "rate limit exceeded"}
	runner.nextRegisterAttempt = time.Now().Add(-time.Second)
	if runner.registerAgentToken(ctx, "rate-limited") {
		t.Fatalf("expected register to fail on 429")
	}
	if runner.registerBackoff != agentTokenRegisterRetryInterval {
		t.Fatalf("expected full %s cooldown on 429, got %s", agentTokenRegisterRetryInterval, runner.registerBackoff)
	}

	// 4. Server comes up -> collectAndReport re-registers, reports stats, and immediately recovers remote config.
	cp.registerErr = nil
	cp.serverUp = true
	runner.nextRegisterAttempt = time.Now().Add(-time.Second)
	runner.collectAndReport(ctx)

	if runner.agentToken != "dedicated-cold-boot-token" {
		t.Fatalf("expected token registered in memory, got token=%q", runner.agentToken)
	}
	if runner.registerBackoff != 0 {
		t.Fatalf("expected registerBackoff reset to 0 after success, got %s", runner.registerBackoff)
	}
	if runner.configSyncNeeded {
		t.Fatalf("expected configSyncNeeded cleared after automatic recovery")
	}
	_, iv := runner.runtimeCfg.Snapshot()
	if iv != 25*time.Second {
		t.Fatalf("expected remote test interval 25s applied immediately on recovery, got %v", iv)
	}
}

func TestStatelessZeroFileAgentIdentityAndRuntimeTokenHandoff(t *testing.T) {
	t.Run("docker HostRoot fingerprint and explicit node ID write zero files", func(t *testing.T) {
		tempHome := t.TempDir()
		t.Setenv("HOME", tempHome)
		t.Setenv("USERPROFILE", tempHome)

		hostRoot := t.TempDir()
		if err := os.MkdirAll(filepath.Join(hostRoot, "etc"), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(hostRoot, "etc", "machine-id"), []byte("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n"), 0o644); err != nil {
			t.Fatal(err)
		}

		firstID, err := ResolveOrCreateNodeIDWithOptions(NodeIDOptions{IsDocker: true, HostRoot: hostRoot})
		if err != nil || firstID == "" {
			t.Fatalf("expected derived docker node ID, got %q err=%v", firstID, err)
		}
		secondID, err := ResolveOrCreateNodeIDWithOptions(NodeIDOptions{IsDocker: true, HostRoot: hostRoot})
		if err != nil || secondID != firstID {
			t.Fatalf("expected deterministic docker fingerprint ID %q, got %q err=%v", firstID, secondID, err)
		}

		const explicitID = "550e8400-e29b-41d4-a716-446655440099"
		gotExplicit, err := ResolveOrCreateNodeIDWithOptions(NodeIDOptions{Explicit: explicitID, IsDocker: true})
		if err != nil || gotExplicit != explicitID {
			t.Fatalf("expected explicit ID %q, got %q err=%v", explicitID, gotExplicit, err)
		}
		if entries, err := os.ReadDir(tempHome); err != nil || len(entries) != 0 {
			t.Fatalf("expected zero files written in tempHome, entries=%d err=%v", len(entries), err)
		}
	})

	t.Run("stateless runner exchanges token in memory, allows remote update, and exports runtime token", func(t *testing.T) {
		origApply := applyBinaryReleaseAsset
		origRestart := restartSelf
		origCanSelf := canSelfUpdate
		defer func() {
			applyBinaryReleaseAsset = origApply
			restartSelf = origRestart
			canSelfUpdate = origCanSelf
			_ = os.Unsetenv(runtimeAgentTokenEnv)
		}()

		canSelfUpdate = func() bool { return true }
		applyBinaryReleaseAsset = func(context.Context, string, string, string, string) error { return nil }
		var seenRuntimeToken string
		restartDone := make(chan struct{})
		restartSelf = func() error {
			seenRuntimeToken = os.Getenv(runtimeAgentTokenEnv)
			close(restartDone)
			return nil
		}

		cp := &reconnectControlPlane{
			expectedNodeID:         "stateless-node-1",
			expectedBootstrapToken: "bootstrap-secret",
			issuedToken:            "dedicated-in-memory-token",
		}
		cfg := Config{
			ServerURL:    "https://monitor.example.com",
			NodeID:       "stateless-node-1",
			NodeName:     "stateless-host",
			AgentToken:   "bootstrap-secret",
			AgentVersion: "v0.9.6",
		}
		runner := newAgentRunner(cfg, cp, metrics.NewCollector("stateless-node-1", "stateless-host", "", nil))
		runner.collectDiskDetails = nil
		runner.bootstrapToken(context.Background())

		if runner.agentToken != "dedicated-in-memory-token" {
			t.Fatalf("expected in-memory dedicated token, got token=%q", runner.agentToken)
		}

		runner.applyRemoteConfig(context.Background(), RemoteConfig{
			Update: &RemoteUpdateInstruction{
				ID:          "upd-stateless-1",
				Version:     "v0.9.7",
				DownloadURL: "https://github.com/retvyn/Vitals/releases/download/v0.9.7/vitals-agent-windows-amd64.exe",
				ChecksumURL: "https://github.com/retvyn/Vitals/releases/download/v0.9.7/SHA256SUMS",
			},
		})
		select {
		case <-restartDone:
		case <-time.After(3 * time.Second):
			t.Fatal("timed out waiting for stateless remote update restart")
		}
		runner.updateWG.Wait()
		if seenRuntimeToken != "dedicated-in-memory-token" {
			t.Fatalf("expected %s=%q during RestartSelf, got %q", runtimeAgentTokenEnv, "dedicated-in-memory-token", seenRuntimeToken)
		}
	})
}

func TestDockerAgentInContainerUpdateAndUnsupportedGuidance(t *testing.T) {
	origCanSelf := canSelfUpdate
	origApplyAsset := applyBinaryReleaseAsset
	origRestart := restartSelf
	defer func() {
		canSelfUpdate = origCanSelf
		applyBinaryReleaseAsset = origApplyAsset
		restartSelf = origRestart
	}()

	cfg := Config{
		ServerURL:    "https://monitor.example.com",
		NodeID:       "docker-node-1",
		AgentVersion: "v1.0.0",
	}
	update := &RemoteUpdateInstruction{
		ID:          "upd-docker-1",
		Version:     "v1.1.0",
		DownloadURL: "https://github.com/retvyn/Vitals/releases/download/v1.1.0/vitals-agent-linux-amd64",
		ChecksumURL: "https://github.com/retvyn/Vitals/releases/download/v1.1.0/SHA256SUMS",
	}

	t.Run("performs in-container binary self-update without docker.sock", func(t *testing.T) {
		canSelfUpdate = func() bool { return true }
		binaryCalls := 0
		restartCalls := 0
		applyBinaryReleaseAsset = func(context.Context, string, string, string, string) error {
			binaryCalls++
			return nil
		}
		restartSelf = func() error {
			restartCalls++
			return nil
		}

		var states []string
		report := func(_ context.Context, _ string, state, _, _ string) error {
			states = append(states, state)
			return nil
		}
		if err := maybeApplyRemoteUpdate(context.Background(), report, cfg, update); err != nil {
			t.Fatalf("maybeApplyRemoteUpdate failed: %v", err)
		}
		if binaryCalls != 1 || restartCalls != 1 {
			t.Fatalf("expected binary=1 restart=1, got binary=%d restart=%d", binaryCalls, restartCalls)
		}
		if !slices.Equal(states, []string{"updating", "restarting"}) {
			t.Fatalf("unexpected reported states: %v", states)
		}
	})

	t.Run("reports clear writable-/app guidance without docker.sock when container binary dir is read-only", func(t *testing.T) {
		t.Setenv("VITALS_DEPLOY_MODE", string(updater.DeployModeDocker))
		canSelfUpdate = func() bool { return false }

		var gotState, gotMessage string
		report := func(_ context.Context, _ string, state, _, message string) error {
			gotState = state
			gotMessage = message
			return nil
		}
		if err := maybeApplyRemoteUpdate(context.Background(), report, cfg, update); err != nil {
			t.Fatalf("unexpected error reporting unsupported update: %v", err)
		}
		if gotState != "failed" || gotMessage == "" || strings.Contains(gotMessage, "docker.sock") {
			t.Fatalf("expected failed state with clean /app guidance (no docker.sock), got state=%q message=%q", gotState, gotMessage)
		}
	})
}

func TestControlPlaneTransportIPv6OnlyServerGRPCAndHTTPFallback(t *testing.T) {
	ln, err := net.Listen("tcp6", "[::1]:0")
	if err != nil {
		t.Skipf("IPv6 loopback unavailable on test host: %v", err)
	}
	defer ln.Close()

	rpcStub := &stubAgentRPCServer{}
	grpcSrv := grpc.NewServer(grpc.ForceServerCodec(agentrpc.GobCodec{}))
	agentrpc.RegisterAgentServiceServer(grpcSrv, rpcStub)
	defer grpcSrv.Stop()

	var httpCalls atomic.Int32
	httpMux := http.NewServeMux()
	httpMux.HandleFunc("/api/v1/ingest", func(w http.ResponseWriter, _ *http.Request) {
		httpCalls.Add(1)
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"status": "ok", "refresh_config": false})
	})

	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.ProtoMajor == 2 && strings.HasPrefix(strings.ToLower(r.Header.Get("Content-Type")), "application/grpc") {
			grpcSrv.ServeHTTP(w, r)
			return
		}
		httpMux.ServeHTTP(w, r)
	})

	protos := new(http.Protocols)
	protos.SetHTTP1(true)
	protos.SetUnencryptedHTTP2(true)
	srv := &http.Server{Handler: handler, Protocols: protos}
	go func() { _ = srv.Serve(ln) }()
	defer srv.Close()

	_, port, err := net.SplitHostPort(ln.Addr().String())
	if err != nil {
		t.Fatalf("SplitHostPort(%q): %v", ln.Addr().String(), err)
	}

	// Verify both bracketed ("http://[::1]:PORT") and unbracketed ("http://::1:PORT") IPv6 URLs work for gRPC and HTTP fallback.
	for _, rawURL := range []string{"http://[::1]:" + port, "http://::1:" + port} {
		rpcStub.failGRPC.Store(false)
		beforeGRPC := rpcStub.grpcCalls.Load()
		beforeHTTP := httpCalls.Load()

		tr := newControlPlaneTransportWithOptions(
			Config{ServerURL: rawURL, NodeID: "ipv6-only-node"},
			&http.Client{Timeout: 5 * time.Second},
			grpcTransportOptions{fallbackBackoff: time.Second, dialTimeout: 2 * time.Second, callTimeout: 2 * time.Second},
		)
		sample := metrics.NodeStats{NodeID: "ipv6-only-node", PublicIPv6: "2001:db8::88"}
		if _, err := tr.ReportStats(context.Background(), sample, "tok-v6"); err != nil {
			_ = tr.Close()
			t.Fatalf("gRPC ReportStats over tcp6 (%s) failed: %v", rawURL, err)
		}
		if rpcStub.grpcCalls.Load() != beforeGRPC+1 {
			_ = tr.Close()
			t.Fatalf("expected gRPC call over tcp6 (%s), got delta=%d", rawURL, rpcStub.grpcCalls.Load()-beforeGRPC)
		}

		rpcStub.failGRPC.Store(true)
		if _, err := tr.ReportStats(context.Background(), sample, "tok-v6"); err != nil {
			_ = tr.Close()
			t.Fatalf("HTTP fallback ReportStats over tcp6 (%s) failed: %v", rawURL, err)
		}
		if httpCalls.Load() != beforeHTTP+1 {
			_ = tr.Close()
			t.Fatalf("expected HTTP fallback call over tcp6 (%s), got delta=%d", rawURL, httpCalls.Load()-beforeHTTP)
		}
		_ = tr.Close()
	}
}
