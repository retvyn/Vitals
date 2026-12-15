//go:build !windows

package cmdutil

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"syscall"
	"time"
)

func RunService(string, string, time.Duration, func(context.Context) error) (bool, error) {
	return false, nil
}

func HideWindow(cmd *exec.Cmd) {
	if cmd == nil {
		return
	}
	if cmd.SysProcAttr == nil {
		cmd.SysProcAttr = &syscall.SysProcAttr{}
	}
	cmd.SysProcAttr.Setpgid = true
	if cmd.Cancel != nil {
		cmd.Cancel = func() error {
			if cmd.Process == nil || cmd.Process.Pid <= 0 {
				return nil
			}
			if err := syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL); errors.Is(err, syscall.ESRCH) {
				return os.ErrProcessDone
			} else if err != nil {
				return cmd.Process.Kill()
			}
			return nil
		}
	}
	if cmd.WaitDelay == 0 {
		cmd.WaitDelay = 500 * time.Millisecond
	}
}
