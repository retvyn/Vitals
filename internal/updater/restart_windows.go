//go:build windows

package updater

import (
	"cmp"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/svc"
	"golang.org/x/sys/windows/svc/mgr"
)

const (
	winRestartPIDEnv     = "VITALS_WINDOWS_RESTART_PID"
	winRestartSvcEnv     = "VITALS_WINDOWS_RESTART_SVC"
	winRestartBackupEnv  = "VITALS_WINDOWS_RESTART_BACKUP"
	winRestartHasHookEnv = "VITALS_WINDOWS_RESTART_HAS_HOOK"
	winServiceNameEnv    = "VITALS_WINDOWS_SERVICE_NAME"
)

func configureSmokeTestCmd(cmd *exec.Cmd) {
	if cmd == nil {
		return
	}
	if cmd.SysProcAttr == nil {
		cmd.SysProcAttr = &syscall.SysProcAttr{}
	}
	cmd.SysProcAttr.HideWindow = true
	if cmd.WaitDelay == 0 {
		cmd.WaitDelay = 500 * time.Millisecond
	}
}

func winErrnoCode(err error) (uint32, bool) {
	var errno syscall.Errno
	if errors.As(err, &errno) {
		return uint32(errno), true
	}
	return 0, false
}

func isRetryableWinFileErr(err error) bool {
	if err == nil || errors.Is(err, os.ErrNotExist) {
		return false
	}
	if code, ok := winErrnoCode(err); ok {
		return isTransientWinFileCode(code)
	}
	return false
}

func isTransientWinExecErr(err error) bool {
	return isRetryableWinFileErr(err)
}

func classifyWinServiceStartErr(err error) winServiceStartAction {
	if code, ok := winErrnoCode(err); ok {
		return classifyWinServiceStartCode(code)
	}
	return winServiceStartOtherFailure
}

func classifyWinSCExecErr(err error) winServiceStartAction {
	var exitErr *exec.ExitError
	if errors.As(err, &exitErr) && exitErr.ExitCode() > 0 {
		return classifyWinServiceStartCode(uint32(exitErr.ExitCode()))
	}
	if code, ok := winErrnoCode(err); ok {
		return classifyWinServiceStartCode(code)
	}
	return winServiceStartOtherFailure
}

func hasStopHook() bool {
	stopHookMu.Lock()
	ok := stopHook != nil
	stopHookMu.Unlock()
	return ok
}

func startDetachedWinProcessOnce(exePath string, args, env []string, breakaway bool) error {
	flags := uint32(windows.CREATE_NEW_PROCESS_GROUP | windows.DETACHED_PROCESS)
	if breakaway {
		flags |= windows.CREATE_BREAKAWAY_FROM_JOB
	}
	cmd := exec.Command(exePath, args...)
	cmd.Env = env
	cmd.SysProcAttr = &syscall.SysProcAttr{
		HideWindow:    true,
		CreationFlags: flags,
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	_ = cmd.Process.Release()
	return nil
}

func startDetachedWinProcess(exePath string, args, env []string) error {
	err := startDetachedWinProcessOnce(exePath, args, env, true)
	if err != nil && (errors.Is(err, windows.ERROR_ACCESS_DENIED) || errors.Is(err, windows.ERROR_INVALID_PARAMETER)) {
		err = startDetachedWinProcessOnce(exePath, args, env, false)
	}
	return err
}

func startDetachedWinProcessWithRetry(exePath string, args, env []string, maxAttempts int) error {
	if maxAttempts < 1 {
		maxAttempts = 1
	}
	var lastErr error
	for attempt := range maxAttempts {
		lastErr = startDetachedWinProcess(exePath, args, env)
		if lastErr == nil {
			return nil
		}
		if !isTransientWinExecErr(lastErr) {
			return lastErr
		}
		if attempt+1 < maxAttempts {
			winRetrySleepFn(winServiceRetryDelay(attempt))
		}
	}
	return lastErr
}

func RestartSelf() error {
	exePath, err := targetExecutableForRestart()
	if err != nil {
		return err
	}
	backupPath := cmp.Or(rememberedBackupExecutablePath(), exePath+".backup")
	svcName := strings.TrimSpace(os.Getenv(winServiceNameEnv))
	if isSvc, err := svc.IsWindowsService(); err != nil || !isSvc {
		svcName = ""
	}
	extra := []string{
		winRestartPIDEnv + "=" + strconv.Itoa(os.Getpid()),
		winRestartBackupEnv + "=" + backupPath,
	}
	if hasStopHook() {
		extra = append(extra, winRestartHasHookEnv+"=1")
	}
	if svcName != "" {
		extra = append(extra, winRestartSvcEnv+"="+svcName)
	}
	if err := startDetachedWinProcessWithRetry(exePath, os.Args[1:], filteredExecEnv(extra...), 4); err != nil {
		return fmt.Errorf("启动 Windows 更新重启助手失败: %w", err)
	}
	if triggerStopHook() {
		return nil
	}
	if svcName == "" {
		os.Exit(0)
	}
	return nil
}

func isWinProcessAlive(pid int) bool {
	if pid <= 0 {
		return false
	}
	h, err := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(pid))
	if err != nil {
		return false
	}
	defer func() { _ = windows.CloseHandle(h) }()
	res, err := windows.WaitForSingleObject(h, 0)
	return err == nil && res == uint32(windows.WAIT_TIMEOUT)
}

func cleanupWinBackupTargets(exePath string) {
	cleanupTargets := []string{strings.TrimSpace(os.Getenv(winRestartBackupEnv))}
	if exePath != "" {
		cleanupTargets = append(cleanupTargets, exePath+".backup")
		if oldMatches, err := filepath.Glob(exePath + ".old.*"); err == nil {
			cleanupTargets = append(cleanupTargets, oldMatches...)
		}
	}
	for range 10 {
		pending := false
		for _, p := range cleanupTargets {
			if p == "" {
				continue
			}
			if err := os.Remove(p); err != nil && !os.IsNotExist(err) {
				pending = true
			}
		}
		if !pending {
			break
		}
		time.Sleep(200 * time.Millisecond)
	}
	if exePath != "" {
		if failedMatches, err := filepath.Glob(exePath + ".failed.*"); err == nil {
			for _, p := range failedMatches {
				_ = os.Remove(p)
			}
		}
	}
}

func waitWinProcessExit(pid int, timeoutMs uint32) {
	if pid <= 0 {
		return
	}
	if h, err := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(pid)); err == nil {
		_, _ = windows.WaitForSingleObject(h, timeoutMs)
		_ = windows.CloseHandle(h)
	}
}

func scheduleWinDeleteOnReboot(path string) {
	if path == "" {
		return
	}
	if p, err := syscall.UTF16PtrFromString(path); err == nil {
		_ = windows.MoveFileEx(p, nil, windows.MOVEFILE_DELAY_UNTIL_REBOOT)
	}
}

func CleanupStaleWindowsArtifacts() {
	exePath, err := resolveExecutablePathFn()
	if err != nil || exePath == "" {
		return
	}
	if failedMatches, err := filepath.Glob(exePath + ".failed.*"); err == nil {
		for _, p := range failedMatches {
			_ = os.Remove(p)
		}
	}
	if oldMatches, err := filepath.Glob(exePath + ".old.*"); err == nil {
		cutoff := time.Now().Add(-5 * time.Minute)
		for _, p := range oldMatches {
			if info, statErr := os.Stat(p); statErr == nil && info.ModTime().Before(cutoff) {
				_ = os.Remove(p)
			}
		}
	}
}

func restoreWinBackupTarget(exePath string) bool {
	if exePath == "" {
		return false
	}
	candidates := []string{strings.TrimSpace(os.Getenv(winRestartBackupEnv)), exePath + ".backup"}
	backupPath := ""
	for _, c := range candidates {
		if c == "" {
			continue
		}
		if _, err := os.Stat(c); err == nil {
			backupPath = c
			break
		}
	}
	if backupPath == "" {
		return false
	}
	failedPath := exePath + ".failed." + strconv.FormatInt(time.Now().UnixNano(), 10)
	movedCurrent := false
	if _, err := os.Stat(exePath); err == nil {
		if err := renameWithRetry(exePath, failedPath, defaultWinRenameAttempts, isRetryableWinFileErr); err != nil {
			return false
		}
		movedCurrent = true
	}
	if err := renameWithRetry(backupPath, exePath, defaultWinRollbackRenameAttempts, isRetryableWinFileErr); err != nil {
		if movedCurrent {
			_ = renameWithRetry(failedPath, exePath, defaultWinRollbackRenameAttempts, isRetryableWinFileErr)
		}
		return false
	}
	if movedCurrent {
		if err := os.Remove(failedPath); err != nil && !os.IsNotExist(err) {
			scheduleWinDeleteOnReboot(failedPath)
		}
	}
	return true
}

func MaybeRunWindowsRestartHelper() bool {
	pidStr := strings.TrimSpace(os.Getenv(winRestartPIDEnv))
	if pidStr == "" {
		return false
	}
	oldPID, _ := strconv.Atoi(pidStr)
	exePath, _ := resolveExecutablePath()
	svcName := strings.TrimSpace(os.Getenv(winRestartSvcEnv))
	hasHook := strings.TrimSpace(os.Getenv(winRestartHasHookEnv)) == "1"

	if svcName != "" {
		// If a stop hook is registered (e.g. Agent), give the process time to exit gracefully first;
		// if no stop hook is registered (e.g. Server), stop immediately via SCM instead of stalling 30s.
		if hasHook {
			waitWinProcessExit(oldPID, 30_000)
		}
		if restartWindowsServiceViaSCM(svcName, oldPID, exePath) == winServiceRestartFallbackSC {
			restartWindowsServiceViaSC(svcName, oldPID, exePath)
		}
		return true
	}

	waitWinProcessExit(oldPID, 30_000)
	if exePath != "" {
		if err := startDetachedWinProcessWithRetry(exePath, os.Args[1:], filteredExecEnv(), 6); err == nil {
			cleanupWinBackupTargets(exePath)
		} else if (oldPID <= 0 || !isWinProcessAlive(oldPID)) && restoreWinBackupTarget(exePath) {
			_ = startDetachedWinProcessWithRetry(exePath, os.Args[1:], filteredExecEnv(), 3)
		}
	}
	return true
}

func openWindowsServiceLeastPrivilege(name string) (*mgr.Mgr, *mgr.Service, error) {
	scmHandle, err := windows.OpenSCManager(nil, nil, windows.SC_MANAGER_CONNECT)
	if err != nil {
		return nil, nil, err
	}
	m := &mgr.Mgr{Handle: scmHandle}
	namePtr, err := syscall.UTF16PtrFromString(name)
	if err != nil {
		_ = m.Disconnect()
		return nil, nil, err
	}
	svcHandle, err := windows.OpenService(
		m.Handle,
		namePtr,
		windows.SERVICE_QUERY_STATUS|windows.SERVICE_START|windows.SERVICE_STOP,
	)
	if err != nil {
		_ = m.Disconnect()
		return nil, nil, err
	}
	return m, &mgr.Service{Name: name, Handle: svcHandle}, nil
}

func mapWinServiceState(state svc.State) winServiceState {
	switch state {
	case svc.Stopped:
		return winSvcStopped
	case svc.StartPending:
		return winSvcStartPending
	case svc.StopPending:
		return winSvcStopPending
	case svc.Running:
		return winSvcRunning
	default:
		return winSvcOther
	}
}

func restartWindowsServiceViaSCM(name string, oldPID int, exePath string) winServiceRestartOutcome {
	m, s, err := openWindowsServiceLeastPrivilege(name)
	if err != nil {
		return winServiceRestartFallbackSC
	}
	defer func() { _ = m.Disconnect() }()
	defer func() { _ = s.Close() }()

	ops := winServiceOps{
		now:             time.Now,
		sleep:           time.Sleep,
		isProcessAlive:  isWinProcessAlive,
		waitProcessExit: waitWinProcessExit,
		query: func() (winServiceStatus, error) {
			st, qErr := s.Query()
			if qErr != nil {
				return winServiceStatus{}, qErr
			}
			return winServiceStatus{
				State:     mapWinServiceState(st.State),
				ProcessID: st.ProcessId,
			}, nil
		},
		stop: func() error {
			_, stopErr := s.Control(svc.Stop)
			return stopErr
		},
		start:            func() error { return s.Start() },
		classifyStartErr: classifyWinServiceStartErr,
		cleanupBackup:    func() { cleanupWinBackupTargets(exePath) },
		restoreBackup:    func() bool { return restoreWinBackupTarget(exePath) },
	}
	return runWinServiceRestartLoop(ops, oldPID, time.Now().Add(90*time.Second))
}

func runSCCommand(args ...string) error {
	cmd := exec.Command("sc.exe", args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	return cmd.Run()
}

func queryWinServiceViaSC(svcName string) (winServiceStatus, bool) {
	cmd := exec.Command("sc.exe", "queryex", svcName)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	out, err := cmd.Output()
	if err != nil {
		return winServiceStatus{}, false
	}
	return parseWinSCQueryExOutput(string(out))
}

func restartWindowsServiceViaSC(svcName string, oldPID int, exePath string) bool {
	ops := winSCOps{
		now:              time.Now,
		sleep:            time.Sleep,
		isProcessAlive:   isWinProcessAlive,
		waitProcessExit:  waitWinProcessExit,
		query:            func() (winServiceStatus, bool) { return queryWinServiceViaSC(svcName) },
		stop:             func() error { return runSCCommand("stop", svcName) },
		start:            func() error { return runSCCommand("start", svcName) },
		classifyStartErr: classifyWinSCExecErr,
		cleanupBackup:    func() { cleanupWinBackupTargets(exePath) },
		restoreBackup:    func() bool { return restoreWinBackupTarget(exePath) },
	}
	return runWinSCFallbackLoop(ops, oldPID, time.Now().Add(90*time.Second))
}
