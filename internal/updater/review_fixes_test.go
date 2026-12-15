package updater

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"testing"

	"github.com/docker/docker/api/types/container"
	"github.com/docker/docker/api/types/network"
)

func TestVerifyBinaryVersionRejectsUnparseableOutputForSemverTarget(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture is unix-only")
	}
	bin := filepath.Join(t.TempDir(), "fake-agent")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\necho \"Vitals Agent dev (commit none)\"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := verifyBinaryVersion(context.Background(), bin, "v1.2.3"); err == nil {
		t.Fatalf("expected verifyBinaryVersion to fail-closed when -version output has no semver")
	}
}

func TestBuildReplacementContainerSpecMatchesNetworkID(t *testing.T) {
	inspect := container.InspectResponse{
		ContainerJSONBase: &container.ContainerJSONBase{
			ID: "1234567890abcdef1234567890abcdef",
			HostConfig: &container.HostConfig{
				NetworkMode: "abcdef1234567890",
			},
		},
		Config: &container.Config{Image: "ghcr.io/retvyn/vitals-agent:v1.0.0"},
		NetworkSettings: &container.NetworkSettings{
			Networks: map[string]*network.EndpointSettings{
				"app_net":   {NetworkID: "abcdef1234567890deadbeef"},
				"extra_net": {NetworkID: "9999999999999999deadbeef"},
			},
		},
	}
	_, hc, netCfg, extra := buildReplacementSpec(inspect, "ghcr.io/retvyn/vitals-agent:v1.1.0", "n1")
	if string(hc.NetworkMode) != "app_net" {
		t.Fatalf("expected HostConfig.NetworkMode synced to primary network name 'app_net', got %q", hc.NetworkMode)
	}
	if netCfg == nil || netCfg.EndpointsConfig["app_net"] == nil {
		t.Fatalf("expected primary EndpointsConfig to contain 'app_net', got %+v", netCfg)
	}
	if extra["extra_net"] == nil {
		t.Fatalf("expected extra networks to retain 'extra_net', got %+v", extra)
	}
}
