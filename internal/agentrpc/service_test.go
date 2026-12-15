package agentrpc

import (
	"context"
	"errors"
	"net"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"vitals/internal/metrics"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/grpc/test/bufconn"
)

type recordingAgentService struct {
	mu              sync.Mutex
	lastMD          metadata.MD
	lastRegister    *RegisterRequest
	lastGetConfig   *ConfigRequest
	lastReportStats *ReportStatsRequest
	lastReportUpd   *ReportUpdateRequest

	registerResp    *RegisterResponse
	configResp      *ConfigResponse
	reportStatsResp *ReportStatsResponse
	reportUpdResp   *ReportUpdateResponse

	registerErr    error
	configErr      error
	reportStatsErr error
	reportUpdErr   error
}

func (s *recordingAgentService) captureMD(ctx context.Context) {
	if md, ok := metadata.FromIncomingContext(ctx); ok {
		s.lastMD = md.Copy()
	} else {
		s.lastMD = nil
	}
}

func (s *recordingAgentService) Register(ctx context.Context, req *RegisterRequest) (*RegisterResponse, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.captureMD(ctx)
	s.lastRegister = req
	if s.registerErr != nil {
		return nil, s.registerErr
	}
	return s.registerResp, nil
}

func (s *recordingAgentService) GetConfig(ctx context.Context, req *ConfigRequest) (*ConfigResponse, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.captureMD(ctx)
	s.lastGetConfig = req
	if s.configErr != nil {
		return nil, s.configErr
	}
	return s.configResp, nil
}

func (s *recordingAgentService) ReportStats(ctx context.Context, req *ReportStatsRequest) (*ReportStatsResponse, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.captureMD(ctx)
	s.lastReportStats = req
	if s.reportStatsErr != nil {
		return nil, s.reportStatsErr
	}
	return s.reportStatsResp, nil
}

func (s *recordingAgentService) ReportUpdate(ctx context.Context, req *ReportUpdateRequest) (*ReportUpdateResponse, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.captureMD(ctx)
	s.lastReportUpd = req
	if s.reportUpdErr != nil {
		return nil, s.reportUpdErr
	}
	return s.reportUpdResp, nil
}

func startBufconnServer(t *testing.T, svc AgentServiceServer, opts ...grpc.ServerOption) AgentServiceClient {
	t.Helper()
	lis := bufconn.Listen(1 << 20)
	srv := grpc.NewServer(opts...)
	RegisterAgentServiceServer(srv, svc)
	done := make(chan struct{})
	go func() {
		defer close(done)
		_ = srv.Serve(lis)
	}()

	conn, err := grpc.NewClient(
		"passthrough:///bufnet",
		grpc.WithContextDialer(func(ctx context.Context, _ string) (net.Conn, error) {
			return lis.DialContext(ctx)
		}),
		grpc.WithTransportCredentials(insecure.NewCredentials()),
	)
	if err != nil {
		srv.Stop()
		_ = lis.Close()
		<-done
		t.Fatalf("grpc.NewClient(bufconn): %v", err)
	}
	t.Cleanup(func() {
		_ = conn.Close()
		srv.Stop()
		_ = lis.Close()
		<-done
	})
	return NewAgentServiceClient(conn)
}

func TestAgentServiceBufconnE2EBothCodecs(t *testing.T) {
	t.Parallel()

	for _, codecName := range []string{BinCodecName, GobCodecName} {
		t.Run(codecName, func(t *testing.T) {
			t.Parallel()

			powerOn := uint64(4200)
			latency := 18.5
			svc := &recordingAgentService{
				registerResp: &RegisterResponse{NodeID: "node-alpha", AgentToken: "tok-dedicated-123"},
				configResp: &ConfigResponse{
					AgentToken:           "tok-dedicated-123",
					TestIntervalSec:      15,
					DiskCheckIntervalSec: 86400,
					Tests: []metrics.NetworkTestConfig{
						{Name: "CF-DNS", Type: "tcp", Host: "1.1.1.1", Port: 443, IntervalSec: 10, PublicOnly: true},
						{Name: "Ping-GW", Type: "icmp", Host: "8.8.8.8", IntervalSec: 30},
					},
					Update: &UpdateInstruction{
						ID:          "upd-42",
						Version:     "v1.2.3",
						DownloadURL: "https://github.com/retvyn/Vitals/releases/download/v1.2.3/vitals-agent-linux-amd64",
						ChecksumURL: "https://github.com/retvyn/Vitals/releases/download/v1.2.3/SHA256SUMS",
						RequestedAt: 1734000000,
					},
				},
				reportStatsResp: &ReportStatsResponse{Status: "ok", RefreshConfig: true},
				reportUpdResp:   &ReportUpdateResponse{Status: "accepted"},
			}
			client := startBufconnServer(t, svc)
			callOpt := grpc.CallContentSubtype(codecName)

			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()

			mdCtx := metadata.NewOutgoingContext(ctx, metadata.Pairs(
				"x-agent-token", "tok-dedicated-123",
				strings.ToLower(AgentCapabilitiesHeader), AgentCapabilityDedicatedToken+","+AgentCapabilityRemoteUpdate,
				"x-trace-id", "trace-"+codecName,
			))

			// 1. Register
			regReq := &RegisterRequest{NodeID: "node-alpha", BootstrapToken: "boot-secret"}
			regResp, err := client.Register(mdCtx, regReq, callOpt)
			if err != nil {
				t.Fatalf("Register(%s): %v", codecName, err)
			}
			if !reflect.DeepEqual(regResp, svc.registerResp) {
				t.Fatalf("Register resp mismatch: got %+v, want %+v", regResp, svc.registerResp)
			}
			if !reflect.DeepEqual(svc.lastRegister, regReq) {
				t.Fatalf("Register req mismatch: got %+v, want %+v", svc.lastRegister, regReq)
			}
			if got := svc.lastMD.Get("x-trace-id"); !slices.Equal(got, []string{"trace-" + codecName}) {
				t.Fatalf("metadata x-trace-id = %v, want [trace-%s]", got, codecName)
			}

			// 2. GetConfig
			cfgReq := &ConfigRequest{
				NodeID:       "node-alpha",
				AgentToken:   "tok-dedicated-123",
				Capabilities: []string{AgentCapabilityDedicatedToken, AgentCapabilityRemoteUpdate},
			}
			cfgResp, err := client.GetConfig(mdCtx, cfgReq, callOpt)
			if err != nil {
				t.Fatalf("GetConfig(%s): %v", codecName, err)
			}
			if !reflect.DeepEqual(cfgResp, svc.configResp) {
				t.Fatalf("GetConfig resp mismatch:\ngot  %+v\nwant %+v", cfgResp, svc.configResp)
			}
			if !reflect.DeepEqual(svc.lastGetConfig, cfgReq) {
				t.Fatalf("GetConfig req mismatch: got %+v, want %+v", svc.lastGetConfig, cfgReq)
			}
			if got := svc.lastMD.Get("x-agent-token"); !slices.Equal(got, []string{"tok-dedicated-123"}) {
				t.Fatalf("metadata x-agent-token = %v, want [tok-dedicated-123]", got)
			}

			// 3. ReportStats
			statsReq := &ReportStatsRequest{
				AgentToken: "tok-dedicated-123",
				Stats: metrics.NodeStats{
					NodeID:            "node-alpha",
					NodeName:          "tokyo-01",
					Hostname:          "tokyo-01.internal",
					OS:                "linux",
					Arch:              "amd64",
					CPU:               metrics.CPUInfo{Model: "AMD EPYC", Cores: 8, UsagePercent: 37.5, Load1: 1.25},
					Memory:            metrics.MemInfo{Total: 16 << 30, Used: 6 << 30, Free: 10 << 30, UsedPercent: 37.5},
					Timestamp:         1734000100,
					AgentVersion:      "v1.2.2",
					DeployMode:        "binary",
					Disk:              []metrics.DiskPartition{{Device: "/dev/nvme0n1p1", Mountpoint: "/", Fstype: "ext4", Total: 500 << 30, Used: 120 << 30, UsedPercent: 24}},
					DiskDetails:       []metrics.DiskDevice{{Name: "nvme0n1", Model: "Samsung 990", Type: "NVMe", System: true, PowerOnHours: &powerOn}},
					GPU:               []metrics.GPUInfo{{Index: 0, Name: "RTX 4090", Vendor: "NVIDIA", UtilizationPercent: 12.5, MemoryTotal: 24 << 30, MemoryUsed: 2 << 30}},
					NetworkTests:      []metrics.NetworkTestResult{{Name: "CF-DNS", Type: "tcp", Host: "1.1.1.1", Port: 443, LatencyMs: &latency, Status: "ok", CheckedAt: 1734000100}},
					PublicIPv4:        "203.0.113.10",
					PublicIPv6:        "2001:db8::10",
					AgentRemoteUpdate: true,
				},
			}
			statsResp, err := client.ReportStats(mdCtx, statsReq, callOpt)
			if err != nil {
				t.Fatalf("ReportStats(%s): %v", codecName, err)
			}
			if !reflect.DeepEqual(statsResp, svc.reportStatsResp) {
				t.Fatalf("ReportStats resp mismatch: got %+v, want %+v", statsResp, svc.reportStatsResp)
			}
			if svc.lastReportStats == nil || svc.lastReportStats.AgentToken != statsReq.AgentToken || svc.lastReportStats.Stats.NodeID != "node-alpha" || svc.lastReportStats.Stats.CPU.Cores != 8 || svc.lastReportStats.Stats.Memory.Total != 16<<30 || !svc.lastReportStats.Stats.AgentRemoteUpdate || len(svc.lastReportStats.Stats.DiskDetails) != 1 || svc.lastReportStats.Stats.DiskDetails[0].PowerOnHours == nil || *svc.lastReportStats.Stats.DiskDetails[0].PowerOnHours != powerOn {
				t.Fatalf("ReportStats req mismatch: got %+v", svc.lastReportStats)
			}
			if len(svc.lastReportStats.Stats.NetworkTests) != 1 || svc.lastReportStats.Stats.NetworkTests[0].LatencyMs == nil || *svc.lastReportStats.Stats.NetworkTests[0].LatencyMs != latency {
				t.Fatalf("ReportStats NetworkTests mismatch: got %+v", svc.lastReportStats.Stats.NetworkTests)
			}

			// 4. ReportUpdate
			updReq := &ReportUpdateRequest{
				NodeID:     "node-alpha",
				AgentToken: "tok-dedicated-123",
				UpdateID:   "upd-42",
				State:      "updating",
				Version:    "v1.2.3",
				Message:    "downloading binary",
			}
			updResp, err := client.ReportUpdate(mdCtx, updReq, callOpt)
			if err != nil {
				t.Fatalf("ReportUpdate(%s): %v", codecName, err)
			}
			if !reflect.DeepEqual(updResp, svc.reportUpdResp) {
				t.Fatalf("ReportUpdate resp mismatch: got %+v, want %+v", updResp, svc.reportUpdResp)
			}
			if !reflect.DeepEqual(svc.lastReportUpd, updReq) {
				t.Fatalf("ReportUpdate req mismatch: got %+v, want %+v", svc.lastReportUpd, updReq)
			}
		})
	}
}

func TestAgentServiceBufconnErrorsAndInterceptor(t *testing.T) {
	t.Parallel()

	for _, codecName := range []string{BinCodecName, GobCodecName} {
		t.Run(codecName, func(t *testing.T) {
			t.Parallel()

			var mu sync.Mutex
			var seenMethods []string
			authInterceptor := func(ctx context.Context, req any, info *grpc.UnaryServerInfo, handler grpc.UnaryHandler) (any, error) {
				mu.Lock()
				seenMethods = append(seenMethods, info.FullMethod)
				mu.Unlock()
				md, _ := metadata.FromIncomingContext(ctx)
				if vals := md.Get("authorization"); len(vals) == 0 || vals[0] != "Bearer secret-ok" {
					return nil, status.Error(codes.Unauthenticated, "missing or invalid authorization metadata")
				}
				return handler(ctx, req)
			}

			svc := &recordingAgentService{
				registerErr:    status.Error(codes.InvalidArgument, "invalid node id"),
				configErr:      status.Error(codes.PermissionDenied, "token revoked"),
				reportStatsErr: status.Error(codes.Unavailable, "store busy"),
				reportUpdErr:   status.Error(codes.FailedPrecondition, "stale update lease"),
			}
			client := startBufconnServer(t, svc, grpc.UnaryInterceptor(authInterceptor))
			callOpt := grpc.CallContentSubtype(codecName)

			// Missing auth metadata is rejected by server interceptor before reaching service handler.
			if _, err := client.GetConfig(context.Background(), &ConfigRequest{NodeID: "n1"}, callOpt); status.Code(err) != codes.Unauthenticated {
				t.Fatalf("expected Unauthenticated without auth header, got %v", err)
			}
			if svc.lastGetConfig != nil {
				t.Fatalf("expected handler not invoked when interceptor rejects request")
			}

			// Valid auth metadata reaches handlers and propagates gRPC status codes accurately.
			authCtx := metadata.NewOutgoingContext(context.Background(), metadata.Pairs("authorization", "Bearer secret-ok"))

			if _, err := client.Register(authCtx, &RegisterRequest{NodeID: "n1"}, callOpt); status.Code(err) != codes.InvalidArgument || !strings.Contains(err.Error(), "invalid node id") {
				t.Fatalf("Register error = %v, want InvalidArgument", err)
			}
			if _, err := client.GetConfig(authCtx, &ConfigRequest{NodeID: "n1"}, callOpt); status.Code(err) != codes.PermissionDenied || !strings.Contains(err.Error(), "token revoked") {
				t.Fatalf("GetConfig error = %v, want PermissionDenied", err)
			}
			if _, err := client.ReportStats(authCtx, &ReportStatsRequest{AgentToken: "t1"}, callOpt); status.Code(err) != codes.Unavailable || !strings.Contains(err.Error(), "store busy") {
				t.Fatalf("ReportStats error = %v, want Unavailable", err)
			}
			if _, err := client.ReportUpdate(authCtx, &ReportUpdateRequest{NodeID: "n1"}, callOpt); status.Code(err) != codes.FailedPrecondition || !strings.Contains(err.Error(), "stale update lease") {
				t.Fatalf("ReportUpdate error = %v, want FailedPrecondition", err)
			}

			mu.Lock()
			gotMethods := slices.Clone(seenMethods)
			mu.Unlock()
			wantMethods := []string{MethodGetConfig, MethodRegister, MethodGetConfig, MethodReportStats, MethodReportUpdate}
			if !slices.Equal(gotMethods, wantMethods) {
				t.Fatalf("interceptor methods = %v, want %v", gotMethods, wantMethods)
			}

			// Canceled client context returns codes.Canceled.
			canceledCtx, cancel := context.WithCancel(authCtx)
			cancel()
			if _, err := client.ReportStats(canceledCtx, &ReportStatsRequest{}, callOpt); status.Code(err) != codes.Canceled {
				t.Fatalf("canceled context error = %v, want Canceled", err)
			}
		})
	}
}

func TestUnaryHandlerDecodeErrorReturnsImmediately(t *testing.T) {
	t.Parallel()

	decodeErr := errors.New("corrupt frame")
	called := false
	h := unaryHandler(MethodRegister, func(context.Context, *RegisterRequest) (*RegisterResponse, error) {
		called = true
		return &RegisterResponse{}, nil
	})
	resp, err := h(nil, context.Background(), func(any) error { return decodeErr }, nil)
	if !errors.Is(err, decodeErr) || resp != nil {
		t.Fatalf("unaryHandler decode error = (%v, %v), want (nil, %v)", resp, err, decodeErr)
	}
	if called {
		t.Fatalf("expected handler not invoked on decode error")
	}
}
