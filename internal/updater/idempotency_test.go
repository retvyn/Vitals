package updater

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/docker/docker/api/types/container"
	"github.com/docker/docker/api/types/image"
)

func TestApplyReleaseAssetRejectsConcurrentInvocation(t *testing.T) {
	t.Setenv("VITALS_DEPLOY_MODE", string(DeployModeBinary))

	tmpDir := t.TempDir()
	exePath := filepath.Join(tmpDir, "vitals-agent")
	if err := os.WriteFile(exePath, []byte("old-binary"), 0o755); err != nil {
		t.Fatalf("write old binary: %v", err)
	}

	origResolve := resolveExecutablePathFn
	origVerify := verifyBinaryFn
	defer func() {
		resolveExecutablePathFn = origResolve
		verifyBinaryFn = origVerify
	}()
	resolveExecutablePathFn = func() (string, error) { return exePath, nil }
	verifyBinaryFn = func(context.Context, string, string) error { return nil }

	payload := []byte("new-binary-payload")
	sumHex := sha256.Sum256(payload)
	assetName := assetNameFor(KindAgent, runtime.GOOS, runtime.GOARCH)
	dlURL := fmt.Sprintf("https://github.com/%s/releases/download/v1.2.3/%s", DefaultRepo, assetName)
	csURL := fmt.Sprintf("https://github.com/%s/releases/download/v1.2.3/%s", DefaultRepo, checksumAssetName)

	inFlight := make(chan struct{})
	release := make(chan struct{})
	var dlHits int
	var mu sync.Mutex

	rt := roundTripFunc(func(req *http.Request) (*http.Response, error) {
		if strings.HasSuffix(req.URL.Path, "/"+checksumAssetName) {
			return &http.Response{
				StatusCode: http.StatusOK,
				Body:       io.NopCloser(strings.NewReader(hex.EncodeToString(sumHex[:]) + "  " + assetName + "\n")),
				Header:     make(http.Header),
			}, nil
		}
		mu.Lock()
		dlHits++
		hit := dlHits
		mu.Unlock()
		if hit == 1 {
			close(inFlight)
			<-release
		}
		return &http.Response{
			StatusCode: http.StatusOK,
			Body:       io.NopCloser(strings.NewReader(string(payload))),
			Header:     make(http.Header),
		}, nil
	})

	c := NewClient(DefaultRepo, KindAgent, "v1.0.0")
	c.HTTPClient = &http.Client{Transport: rt}

	errCh := make(chan error, 1)
	go func() {
		errCh <- c.ApplyReleaseAsset(context.Background(), "v1.2.3", dlURL, csURL)
	}()

	<-inFlight
	// Concurrent duplicate invocation must fail fast with ErrUpdateInProgress.
	if err := c.ApplyReleaseAsset(context.Background(), "v1.2.3", dlURL, csURL); !errors.Is(err, ErrUpdateInProgress) {
		close(release)
		<-errCh
		t.Fatalf("expected ErrUpdateInProgress on concurrent ApplyReleaseAsset, got %v", err)
	}
	close(release)
	if err := <-errCh; err != nil {
		t.Fatalf("primary ApplyReleaseAsset failed: %v", err)
	}
	mu.Lock()
	hits := dlHits
	mu.Unlock()
	if hits != 1 {
		t.Fatalf("expected exactly 1 download attempt, got %d", hits)
	}
}

func startShortFakeDocker(t *testing.T, handler http.HandlerFunc) string {
	t.Helper()
	dir, err := os.MkdirTemp("/tmp", "vupd-*")
	if err != nil {
		t.Fatalf("MkdirTemp: %v", err)
	}
	sock := filepath.Join(dir, "d.sock")
	ln, err := net.Listen("unix", sock)
	if err != nil {
		_ = os.RemoveAll(dir)
		t.Fatalf("listen unix: %v", err)
	}
	srv := &http.Server{Handler: handler}
	go func() { _ = srv.Serve(ln) }()
	t.Cleanup(func() {
		_ = srv.Close()
		_ = ln.Close()
		_ = os.RemoveAll(dir)
	})
	return sock
}

func TestLaunchSelfContainerUpdateDuplicateActiveAndStaleHelper(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("unix socket fake docker server is unix-only")
	}

	writeJSON := func(w http.ResponseWriter, code int, v any) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(code)
		_ = json.NewEncoder(w).Encode(v)
	}

	const helperName = "vitals-update-helper-cm-server"
	const targetImg = "ghcr.io/retvyn/vitals-server:v1.2.0"

	t.Run("active helper blocks duplicate launch without pulling or creating", func(t *testing.T) {
		var mu sync.Mutex
		var helperState string // "", "running", "exited"
		var pulls, creates, removes int

		sock := startShortFakeDocker(t, func(w http.ResponseWriter, r *http.Request) {
			p := r.URL.Path
			switch {
			case strings.HasSuffix(p, "/_ping"):
				w.Header().Set("API-Version", "1.45")
				w.WriteHeader(http.StatusOK)
			case r.Method == http.MethodGet && strings.HasSuffix(p, "/containers/"+helperName+"/json"):
				mu.Lock()
				st := helperState
				mu.Unlock()
				if st == "" {
					writeJSON(w, http.StatusNotFound, map[string]string{"message": "no such container"})
					return
				}
				writeJSON(w, http.StatusOK, container.InspectResponse{
					ContainerJSONBase: &container.ContainerJSONBase{
						ID:    "helper-1",
						Name:  "/" + helperName,
						State: &container.State{Status: st, Running: st == "running"},
					},
				})
			case r.Method == http.MethodDelete && strings.Contains(p, "/containers/"+helperName):
				mu.Lock()
				removes++
				helperState = ""
				mu.Unlock()
				w.WriteHeader(http.StatusNoContent)
			case r.Method == http.MethodPost && strings.HasSuffix(p, "/images/create"):
				mu.Lock()
				pulls++
				mu.Unlock()
				_, _ = io.WriteString(w, "{\"status\":\"Pull complete\"}\n")
			case r.Method == http.MethodPost && strings.HasSuffix(p, "/containers/create"):
				if r.URL.Query().Get("name") != helperName {
					writeJSON(w, http.StatusBadRequest, map[string]string{"message": "unexpected helper name: " + r.URL.Query().Get("name")})
					return
				}
				mu.Lock()
				creates++
				helperState = "created"
				mu.Unlock()
				writeJSON(w, http.StatusCreated, map[string]any{"Id": "helper-1"})
			case r.Method == http.MethodPost && strings.HasSuffix(p, "/containers/helper-1/start"):
				mu.Lock()
				helperState = "running"
				mu.Unlock()
				w.WriteHeader(http.StatusNoContent)
			default:
				http.NotFound(w, r)
			}
		})

		cli, err := newDockerClient(sock)
		if err != nil {
			t.Fatalf("newDockerClient: %v", err)
		}
		defer cli.Close()

		u := &DockerManagedUpdater{
			containerID:      "abcdef123456",
			containerName:    "cm-server",
			helperImage:      "ghcr.io/retvyn/vitals-server:v1.1.0",
			helperEntrypoint: []string{"/app/vitals"},
			socketSource:     "/var/run/docker.sock",
			cli:              cli,
		}

		// First launch succeeds.
		if err := u.LaunchSelfContainerUpdate(context.Background(), targetImg, ""); err != nil {
			t.Fatalf("first LaunchSelfContainerUpdate failed: %v", err)
		}
		// Duplicate launch while helper is running returns ErrUpdateInProgress.
		if err := u.LaunchSelfContainerUpdate(context.Background(), targetImg, ""); !errors.Is(err, ErrUpdateInProgress) {
			t.Fatalf("expected ErrUpdateInProgress on duplicate launch, got %v", err)
		}
		mu.Lock()
		gotPulls, gotCreates := pulls, creates
		mu.Unlock()
		if gotPulls != 1 || gotCreates != 1 {
			t.Fatalf("expected 1 pull & 1 create while active, got pulls=%d creates=%d", gotPulls, gotCreates)
		}

		// Once previous helper has exited (stale), next launch cleans it up and succeeds.
		mu.Lock()
		helperState = container.StateExited
		mu.Unlock()
		if err := u.LaunchSelfContainerUpdate(context.Background(), targetImg, ""); err != nil {
			t.Fatalf("launch after stale exited helper failed: %v", err)
		}
		mu.Lock()
		gotRemoves, gotCreates := removes, creates
		mu.Unlock()
		if gotRemoves != 1 || gotCreates != 2 {
			t.Fatalf("expected stale helper cleaned up once and 2nd create succeeded, got removes=%d creates=%d", gotRemoves, gotCreates)
		}
	})

	t.Run("fresh StateCreated blocks while stale StateCreated recovers", func(t *testing.T) {
		origNow := dockerNow
		defer func() { dockerNow = origNow }()

		baseNow := time.Date(2026, 12, 15, 12, 0, 0, 0, time.UTC)
		dockerNow = func() time.Time { return baseNow }

		var mu sync.Mutex
		helperCreatedAt := baseNow.Add(-30 * time.Second).Format(time.RFC3339Nano)
		helperPresent := true
		var removes, pulls, creates int

		sock := startShortFakeDocker(t, func(w http.ResponseWriter, r *http.Request) {
			p := r.URL.Path
			switch {
			case strings.HasSuffix(p, "/_ping"):
				w.Header().Set("API-Version", "1.45")
				w.WriteHeader(http.StatusOK)
			case r.Method == http.MethodGet && strings.HasSuffix(p, "/containers/"+helperName+"/json"):
				mu.Lock()
				present, created := helperPresent, helperCreatedAt
				mu.Unlock()
				if !present {
					writeJSON(w, http.StatusNotFound, map[string]string{"message": "no such container"})
					return
				}
				writeJSON(w, http.StatusOK, container.InspectResponse{
					ContainerJSONBase: &container.ContainerJSONBase{
						ID:      "helper-created-1",
						Name:    "/" + helperName,
						Created: created,
						State:   &container.State{Status: container.StateCreated},
					},
				})
			case r.Method == http.MethodDelete && strings.Contains(p, "/containers/"+helperName):
				mu.Lock()
				removes++
				helperPresent = false
				mu.Unlock()
				w.WriteHeader(http.StatusNoContent)
			case r.Method == http.MethodPost && strings.HasSuffix(p, "/images/create"):
				mu.Lock()
				pulls++
				mu.Unlock()
				_, _ = io.WriteString(w, "{\"status\":\"Pull complete\"}\n")
			case r.Method == http.MethodPost && strings.HasSuffix(p, "/containers/create"):
				mu.Lock()
				creates++
				helperPresent = true
				mu.Unlock()
				writeJSON(w, http.StatusCreated, map[string]any{"Id": "helper-created-2"})
			case r.Method == http.MethodPost && strings.HasSuffix(p, "/containers/helper-created-2/start"):
				w.WriteHeader(http.StatusNoContent)
			default:
				http.NotFound(w, r)
			}
		})

		cli, err := newDockerClient(sock)
		if err != nil {
			t.Fatalf("newDockerClient: %v", err)
		}
		defer cli.Close()

		u := &DockerManagedUpdater{
			containerID:      "abcdef123456",
			containerName:    "cm-server",
			helperImage:      "ghcr.io/retvyn/vitals-server:v1.1.0",
			helperEntrypoint: []string{"/app/vitals"},
			socketSource:     "/var/run/docker.sock",
			cli:              cli,
		}

		// Fresh StateCreated (<2m) must be treated as active and return ErrUpdateInProgress.
		if err := u.LaunchSelfContainerUpdate(context.Background(), targetImg, ""); !errors.Is(err, ErrUpdateInProgress) {
			t.Fatalf("expected ErrUpdateInProgress for fresh StateCreated helper, got %v", err)
		}
		mu.Lock()
		if removes != 0 || pulls != 0 || creates != 0 {
			mu.Unlock()
			t.Fatalf("expected zero remove/pull/create for fresh StateCreated helper, got removes=%d pulls=%d creates=%d", removes, pulls, creates)
		}
		// Advance helper age past dockerStaleCreatedHelperAge (>=2m): must clean up and succeed.
		helperCreatedAt = baseNow.Add(-dockerStaleCreatedHelperAge - time.Second).Format(time.RFC3339Nano)
		mu.Unlock()

		if err := u.LaunchSelfContainerUpdate(context.Background(), targetImg, ""); err != nil {
			t.Fatalf("expected stale StateCreated helper to be cleaned up and launch to succeed, got %v", err)
		}
		mu.Lock()
		gotRemoves, gotPulls, gotCreates := removes, pulls, creates
		mu.Unlock()
		if gotRemoves != 1 || gotPulls != 1 || gotCreates != 1 {
			t.Fatalf("expected 1 remove, 1 pull, 1 create for stale StateCreated recovery, got removes=%d pulls=%d creates=%d", gotRemoves, gotPulls, gotCreates)
		}
	})

	t.Run("create 409 conflict race maps to ErrUpdateInProgress", func(t *testing.T) {
		sock := startShortFakeDocker(t, func(w http.ResponseWriter, r *http.Request) {
			p := r.URL.Path
			switch {
			case strings.HasSuffix(p, "/_ping"):
				w.Header().Set("API-Version", "1.45")
				w.WriteHeader(http.StatusOK)
			case r.Method == http.MethodGet && strings.HasSuffix(p, "/containers/"+helperName+"/json"):
				writeJSON(w, http.StatusNotFound, map[string]string{"message": "no such container"})
			case r.Method == http.MethodPost && strings.HasSuffix(p, "/images/create"):
				_, _ = io.WriteString(w, "{\"status\":\"Pull complete\"}\n")
			case r.Method == http.MethodPost && strings.HasSuffix(p, "/containers/create"):
				writeJSON(w, http.StatusConflict, map[string]string{"message": "Conflict. The container name is already in use"})
			default:
				http.NotFound(w, r)
			}
		})

		cli, err := newDockerClient(sock)
		if err != nil {
			t.Fatalf("newDockerClient: %v", err)
		}
		defer cli.Close()

		u := &DockerManagedUpdater{
			containerID:      "abcdef123456",
			containerName:    "cm-server",
			helperImage:      "ghcr.io/retvyn/vitals-server:v1.1.0",
			helperEntrypoint: []string{"/app/vitals"},
			socketSource:     "/var/run/docker.sock",
			cli:              cli,
		}
		if err := u.LaunchSelfContainerUpdate(context.Background(), targetImg, ""); !errors.Is(err, ErrUpdateInProgress) {
			t.Fatalf("expected ErrUpdateInProgress on 409 conflict, got %v", err)
		}
	})
}

func TestRunDockerRecreateHelperSkipsWhenAlreadyOnTargetImage(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("unix socket fake docker server is unix-only")
	}

	const (
		targetID  = "1111111111111111111111111111111111111111111111111111111111111111"
		targetImg = "ghcr.io/retvyn/vitals-server:v1.2.0"
		imgDigest = "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	)

	var mutatingOps []string
	sock := startShortFakeDocker(t, func(w http.ResponseWriter, r *http.Request) {
		p := r.URL.Path
		w.Header().Set("Content-Type", "application/json")
		switch {
		case strings.HasSuffix(p, "/_ping"):
			w.Header().Set("API-Version", "1.45")
			w.WriteHeader(http.StatusOK)
		case r.Method == http.MethodGet && strings.HasSuffix(p, "/containers/"+targetID+"/json"):
			_ = json.NewEncoder(w).Encode(container.InspectResponse{
				ContainerJSONBase: &container.ContainerJSONBase{
					ID:         targetID,
					Name:       "/vitals-server",
					Image:      imgDigest,
					State:      &container.State{Running: true, Status: container.StateRunning},
					HostConfig: &container.HostConfig{NetworkMode: "bridge"},
				},
				Config: &container.Config{Image: targetImg},
			})
		case r.Method == http.MethodGet && strings.Contains(p, "/images/") && strings.HasSuffix(p, "/json"):
			_ = json.NewEncoder(w).Encode(image.InspectResponse{ID: imgDigest})
		default:
			mutatingOps = append(mutatingOps, r.Method+" "+p)
			w.WriteHeader(http.StatusInternalServerError)
		}
	})

	t.Setenv("VITALS_DOCKER_HELPER_SOCKET_TARGET", sock)
	t.Setenv("VITALS_DOCKER_HELPER_TARGET_CONTAINER", targetID)
	t.Setenv("VITALS_DOCKER_HELPER_TARGET_IMAGE", targetImg)

	if err := RunDockerRecreateHelper(context.Background()); err != nil {
		t.Fatalf("RunDockerRecreateHelper on already-updated container failed: %v", err)
	}
	if len(mutatingOps) != 0 {
		t.Fatalf("expected 0 mutating docker ops when container already runs target image, got %v", mutatingOps)
	}
}

func TestFilteredExecEnvCaseInsensitive(t *testing.T) {
	t.Setenv("vitals_version", "v0.9.0")
	t.Setenv("Vitals_Commit", "deadbeef")
	t.Setenv("vitals_windows_restart_target", "C:\\vitals.exe")
	t.Setenv("VITALS_KEEP_ME", "ok")

	env := filteredExecEnv("VITALS_EXTRA=1")
	var kept, extra bool
	for _, kv := range env {
		k, _, _ := strings.Cut(kv, "=")
		if strings.EqualFold(k, containerVersionEnvKey) || strings.EqualFold(k, containerCommitEnvKey) || strings.HasPrefix(strings.ToUpper(k), "VITALS_WINDOWS_RESTART_") {
			t.Fatalf("expected %q to be stripped case-insensitively", kv)
		}
		if kv == "VITALS_KEEP_ME=ok" {
			kept = true
		}
		if kv == "VITALS_EXTRA=1" {
			extra = true
		}
	}
	if !kept || !extra {
		t.Fatalf("expected unrelated and extra env vars preserved, kept=%v extra=%v", kept, extra)
	}
}
