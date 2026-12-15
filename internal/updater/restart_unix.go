//go:build !windows

package updater

import (
	"os"
	"syscall"
)

func MaybeRunWindowsRestartHelper() bool { return false }

func RestartSelf() error {
	exePath, err := targetExecutableForRestart()
	if err != nil {
		return err
	}
	return syscall.Exec(exePath, append([]string{exePath}, os.Args[1:]...), filteredExecEnv())
}
