//go:build !windows

package updater

import (
	"errors"
	"os"
	"os/exec"
	"syscall"
	"time"
)

func MaybeRunWindowsRestartHelper() bool { return false }

func CleanupStaleWindowsArtifacts() {}

func configureSmokeTestCmd(cmd *exec.Cmd) {
	if cmd == nil {
		return
	}
	if cmd.WaitDelay == 0 {
		cmd.WaitDelay = 500 * time.Millisecond
	}
}

func isTransientWinExecErr(error) bool { return false }

func isRetryableWinFileErr(err error) bool {
	return err != nil && !errors.Is(err, os.ErrNotExist) && (errors.Is(err, os.ErrPermission) || errors.Is(err, syscall.EBUSY))
}

func RestartSelf() error {
	exePath, err := targetExecutableForRestart()
	if err != nil {
		return err
	}
	return syscall.Exec(exePath, append([]string{exePath}, os.Args[1:]...), filteredExecEnv())
}
