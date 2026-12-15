package metrics

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"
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
