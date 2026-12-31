package metrics

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"github.com/shirou/gopsutil/v4/host"
)

func TestDetectLinuxContainerDoesNotMisclassifyAzureKernelCompilerAsWSL(t *testing.T) {
	root := t.TempDir()
	procKernel := filepath.Join(root, "proc", "sys", "kernel")
	if err := os.MkdirAll(procKernel, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(procKernel, "osrelease"), []byte("6.8.0-1015-azure\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "proc", "version"), []byte("Linux version 6.8.0-1015-azure (build@microsoft.com) (gcc 13.2.0)\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := detectLinuxContainer(root); got != "" {
		t.Fatalf("expected Azure VM kernel banner not to be classified as WSL/container, got %q", got)
	}

	if err := os.WriteFile(filepath.Join(procKernel, "osrelease"), []byte("5.15.153.1-microsoft-standard-WSL2\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := detectLinuxContainer(root); got != "WSL" {
		t.Fatalf("expected WSL2 osrelease to be classified as WSL, got %q", got)
	}
}

func TestReadHostOSReleaseFollowsMultiHopSymlinkAndSingleQuotes(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("symlink test is unix-only")
	}
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "etc"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(root, "usr", "lib"), 0o755); err != nil {
		t.Fatal(err)
	}
	targetFile := filepath.Join(root, "usr", "lib", "os-release.real")
	if err := os.WriteFile(targetFile, []byte("PRETTY_NAME='Debian GNU/Linux 12 (bookworm)'\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("os-release.real", filepath.Join(root, "usr", "lib", "os-release")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("../usr/lib/os-release", filepath.Join(root, "etc", "os-release")); err != nil {
		t.Fatal(err)
	}
	if got := readHostOSRelease(root); got != "Debian GNU/Linux 12 (bookworm)" {
		t.Fatalf("readHostOSRelease = %q, want %q", got, "Debian GNU/Linux 12 (bookworm)")
	}
}

func TestRefreshStaticInfoOSFallbackAndProcessArch(t *testing.T) {
	origHostInfo := hostInfoFn
	origPlatformInfo := platformInfoFn
	defer func() {
		hostInfoFn = origHostInfo
		platformInfoFn = origPlatformInfo
	}()

	for _, tc := range []struct {
		goos, want string
	}{
		{"windows", "Windows"},
		{"darwin", "macOS"},
		{"linux", "Linux"},
		{"freebsd", "FreeBSD"},
		{"openbsd", "openbsd"},
	} {
		if got := fallbackOSLabel(tc.goos); got != tc.want {
			t.Fatalf("fallbackOSLabel(%q) = %q, want %q", tc.goos, got, tc.want)
		}
	}

	// 1. When host.Info() fails (e.g. malformed/missing MachineGuid on Windows),
	// refreshStaticInfoAt should first fall back to host.PlatformInformation() to preserve
	// the real OS product label instead of degrading straight to generic "Windows".
	hostInfoFn = func() (*host.InfoStat, error) {
		return nil, errors.New("HostID incorrect: \"{braced-uuid}\"")
	}
	platformInfoFn = func() (string, string, string, error) {
		return "Microsoft Windows Server 2022 Standard", "Server", "21H2", nil
	}
	c := NewCollector("n-fallback", "n-fallback", t.TempDir(), nil)
	if !c.refreshStaticInfoAt(time.Now(), nil) {
		t.Fatalf("expected initial refreshStaticInfoAt to return true")
	}
	if runtime.GOOS != "linux" && c.staticInfo.OS != "Microsoft Windows Server 2022 Standard 21H2" {
		t.Fatalf("OS = %q, want platformInfo fallback %q", c.staticInfo.OS, "Microsoft Windows Server 2022 Standard 21H2")
	}
	if c.staticInfo.Arch != runtime.GOARCH {
		t.Fatalf("Arch = %q, want process runtime.GOARCH=%q", c.staticInfo.Arch, runtime.GOARCH)
	}

	// 2. When BOTH host.Info() and host.PlatformInformation() fail, fall back to runtime.GOOS label.
	platformInfoFn = func() (string, string, string, error) {
		return "", "", "", errors.New("registry unavailable")
	}
	c.ForceStaticRefresh()
	if !c.refreshStaticInfoAt(time.Now(), nil) {
		t.Fatalf("expected forced refreshStaticInfoAt to return true")
	}
	if c.staticInfo.OS == "" {
		t.Fatalf("expected non-empty OS fallback when both host.Info and PlatformInformation fail")
	}
	if runtime.GOOS != "linux" && c.staticInfo.OS != fallbackOSLabel(runtime.GOOS) {
		t.Fatalf("OS = %q, want %q", c.staticInfo.OS, fallbackOSLabel(runtime.GOOS))
	}
	if c.staticInfo.Arch != runtime.GOARCH {
		t.Fatalf("Arch = %q, want process runtime.GOARCH=%q", c.staticInfo.Arch, runtime.GOARCH)
	}

	// 3. Even when host.Info() reports a different KernelArch (e.g. ARM64 host running x64 emulation),
	// Arch MUST remain process runtime.GOARCH so self-update asset matching never breaks.
	altKernelArch := "aarch64"
	if runtime.GOARCH == "arm64" {
		altKernelArch = "x86_64"
	}
	hostInfoFn = func() (*host.InfoStat, error) {
		return &host.InfoStat{Platform: "", KernelArch: altKernelArch}, nil
	}
	c.ForceStaticRefresh()
	if !c.refreshStaticInfoAt(time.Now(), nil) {
		t.Fatalf("expected forced refreshStaticInfoAt to return true")
	}
	if c.staticInfo.OS == "" {
		t.Fatalf("expected non-empty OS fallback when host.Info().Platform is empty")
	}
	if c.staticInfo.Arch != runtime.GOARCH {
		t.Fatalf("Arch = %q, want runtime.GOARCH=%q (must not use KernelArch=%q)", c.staticInfo.Arch, runtime.GOARCH, altKernelArch)
	}
}
