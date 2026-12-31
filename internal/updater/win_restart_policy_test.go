package updater

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type codedWinErr struct {
	code uint32
	msg  string
}

func (e codedWinErr) Error() string { return fmt.Sprintf("winerr %d: %s", e.code, e.msg) }

func classifyCodedWinErr(err error) winServiceStartAction {
	var ce codedWinErr
	if errors.As(err, &ce) {
		return classifyWinServiceStartCode(ce.code)
	}
	return winServiceStartOtherFailure
}

func TestClassifyWinServiceStartCode(t *testing.T) {
	if got := classifyWinServiceStartCode(winErrServiceAlreadyRunning); got != winServiceStartAlreadyRunning {
		t.Fatalf("1056 = %v, want AlreadyRunning", got)
	}
	for _, code := range []uint32{
		winErrServiceDatabaseLocked,
		winErrServiceCannotAcceptCtrl,
	} {
		if got := classifyWinServiceStartCode(code); got != winServiceStartSCMTransient {
			t.Fatalf("code %d = %v, want SCMTransient", code, got)
		}
	}
	for _, code := range []uint32{
		winErrServiceRequestTimeout,
		winErrSharingViolation,
		winErrLockViolation,
		winErrAccessDenied,
		winErrBusy,
		winErrGenFailure,
		winErrIOPending,
		winErrUserMappedFile,
	} {
		if got := classifyWinServiceStartCode(code); got != winServiceStartRetry {
			t.Fatalf("code %d = %v, want Retry", code, got)
		}
	}
	if !isTransientWinFileCode(winErrUserMappedFile) {
		t.Fatalf("expected ERROR_USER_MAPPED_FILE (1224) to be transient win file error")
	}
	for _, code := range []uint32{
		winErrServiceDisabled,
		winErrServiceDoesNotExist,
		winErrServiceMarkedForDelete,
		winErrServiceLogonFailed,
	} {
		if got := classifyWinServiceStartCode(code); got != winServiceStartPermanentSCMError {
			t.Fatalf("code %d = %v, want PermanentSCMError", code, got)
		}
	}
	if got := classifyWinServiceStartCode(193); got != winServiceStartOtherFailure {
		t.Fatalf("code 193 = %v, want OtherFailure", got)
	}
}

func TestWinServiceRestartLoopRetriesTransientErrorsWithoutRollback(t *testing.T) {
	now := time.Unix(1_700_000_000, 0)
	startErrs := []error{
		codedWinErr{winErrSharingViolation, "defender scanning"},
		codedWinErr{winErrServiceDatabaseLocked, "scm db locked"},
		codedWinErr{winErrAccessDenied, "av lock"},
		nil,
	}
	startIdx := 0
	cleanupCalled := 0
	restoreCalled := 0

	ops := winServiceOps{
		now:              func() time.Time { return now },
		sleep:            func(d time.Duration) { now = now.Add(d) },
		isProcessAlive:   func(int) bool { return false },
		waitProcessExit:  func(int, uint32) {},
		query:            func() (winServiceStatus, error) { return winServiceStatus{State: winSvcStopped}, nil },
		stop:             func() error { return nil },
		start:            func() error { err := startErrs[startIdx]; startIdx++; return err },
		classifyStartErr: classifyCodedWinErr,
		cleanupBackup:    func() { cleanupCalled++ },
		restoreBackup:    func() bool { restoreCalled++; return true },
	}

	got := runWinServiceRestartLoop(ops, 100, now.Add(45*time.Second))
	if got != winServiceRestartSucceeded {
		t.Fatalf("outcome = %v, want Succeeded", got)
	}
	if startIdx != 4 || cleanupCalled != 1 || restoreCalled != 0 {
		t.Fatalf("startCalls=%d cleanup=%d restore=%d, want 4/1/0", startIdx, cleanupCalled, restoreCalled)
	}
}

func TestWinServiceRestartLoopAlreadyRunning1056DoesNotRollback(t *testing.T) {
	now := time.Unix(1_700_000_000, 0)
	queryCalls := 0
	cleanupCalled := 0
	restoreCalled := 0

	ops := winServiceOps{
		now:             func() time.Time { return now },
		sleep:           func(d time.Duration) { now = now.Add(d) },
		isProcessAlive:  func(int) bool { return false },
		waitProcessExit: func(int, uint32) {},
		query: func() (winServiceStatus, error) {
			queryCalls++
			if queryCalls == 1 {
				return winServiceStatus{State: winSvcStopped}, nil
			}
			// SCM auto-recovery started the new process with PID 200.
			return winServiceStatus{State: winSvcRunning, ProcessID: 200}, nil
		},
		stop:             func() error { return nil },
		start:            func() error { return codedWinErr{winErrServiceAlreadyRunning, "already running"} },
		classifyStartErr: classifyCodedWinErr,
		cleanupBackup:    func() { cleanupCalled++ },
		restoreBackup:    func() bool { restoreCalled++; return true },
	}

	got := runWinServiceRestartLoop(ops, 100, now.Add(45*time.Second))
	if got != winServiceRestartSucceeded {
		t.Fatalf("outcome = %v, want Succeeded", got)
	}
	if cleanupCalled != 1 || restoreCalled != 0 {
		t.Fatalf("cleanup=%d restore=%d, want 1/0", cleanupCalled, restoreCalled)
	}
}

func TestWinServiceRestartLoopPermanentSCMErrorAbortsWithoutRollback(t *testing.T) {
	now := time.Unix(1_700_000_000, 0)
	restoreCalled := 0
	startCalls := 0

	ops := winServiceOps{
		now:              func() time.Time { return now },
		sleep:            func(d time.Duration) { now = now.Add(d) },
		isProcessAlive:   func(int) bool { return false },
		waitProcessExit:  func(int, uint32) {},
		query:            func() (winServiceStatus, error) { return winServiceStatus{State: winSvcStopped}, nil },
		stop:             func() error { return nil },
		start:            func() error { startCalls++; return codedWinErr{winErrServiceDisabled, "disabled"} },
		classifyStartErr: classifyCodedWinErr,
		cleanupBackup:    func() {},
		restoreBackup:    func() bool { restoreCalled++; return true },
	}

	got := runWinServiceRestartLoop(ops, 100, now.Add(45*time.Second))
	if got != winServiceRestartAborted {
		t.Fatalf("outcome = %v, want Aborted", got)
	}
	if startCalls != 1 || restoreCalled != 0 {
		t.Fatalf("startCalls=%d restore=%d, want 1/0", startCalls, restoreCalled)
	}
}

func TestWinServiceRestartLoopRollsBackOnlyAfterExhaustingRetries(t *testing.T) {
	now := time.Unix(1_700_000_000, 0)
	startCalls := 0
	restoreCalled := 0
	cleanupCalled := 0

	ops := winServiceOps{
		now:             func() time.Time { return now },
		sleep:           func(d time.Duration) { now = now.Add(d) },
		isProcessAlive:  func(int) bool { return false },
		waitProcessExit: func(int, uint32) {},
		query:           func() (winServiceStatus, error) { return winServiceStatus{State: winSvcStopped}, nil },
		stop:            func() error { return nil },
		start: func() error {
			startCalls++
			if restoreCalled > 0 {
				return nil
			}
			return codedWinErr{193, "bad exe format"}
		},
		classifyStartErr: classifyCodedWinErr,
		cleanupBackup:    func() { cleanupCalled++ },
		restoreBackup:    func() bool { restoreCalled++; return true },
	}

	got := runWinServiceRestartLoop(ops, 100, now.Add(45*time.Second))
	if got != winServiceRestartRolledBack {
		t.Fatalf("outcome = %v, want RolledBack (must not fall back to sc.exe)", got)
	}
	if startCalls != defaultWinSCMOtherMaxAttempts+1 || restoreCalled != 1 || cleanupCalled != 0 {
		t.Fatalf("startCalls=%d restore=%d cleanup=%d, want %d/1/0", startCalls, restoreCalled, cleanupCalled, defaultWinSCMOtherMaxAttempts+1)
	}
}

func TestWinServiceRestartLoopFinalQueryPreventsSpuriousRollback(t *testing.T) {
	now := time.Unix(1_700_000_000, 0)
	queryCalls := 0
	restoreCalled := 0
	cleanupCalled := 0

	ops := winServiceOps{
		now:             func() time.Time { return now },
		sleep:           func(d time.Duration) { now = now.Add(d) },
		isProcessAlive:  func(int) bool { return false },
		waitProcessExit: func(int, uint32) {},
		query: func() (winServiceStatus, error) {
			queryCalls++
			if queryCalls <= defaultWinSCMOtherMaxAttempts {
				return winServiceStatus{State: winSvcStopped}, nil
			}
			return winServiceStatus{State: winSvcRunning, ProcessID: 300}, nil
		},
		stop:             func() error { return nil },
		start:            func() error { return codedWinErr{193, "transient glitch"} },
		classifyStartErr: classifyCodedWinErr,
		cleanupBackup:    func() { cleanupCalled++ },
		restoreBackup:    func() bool { restoreCalled++; return true },
	}

	got := runWinServiceRestartLoop(ops, 100, now.Add(45*time.Second))
	if got != winServiceRestartSucceeded {
		t.Fatalf("outcome = %v, want Succeeded", got)
	}
	if restoreCalled != 0 || cleanupCalled != 1 {
		t.Fatalf("restore=%d cleanup=%d, want 0/1", restoreCalled, cleanupCalled)
	}
}

func TestWinSCFallbackLoopStopsOldProcessRetriesAndHandles1056(t *testing.T) {
	now := time.Unix(1_700_000_000, 0)
	alive := true
	stopCalls := 0
	startCalls := 0
	cleanupCalled := 0
	restoreCalled := 0

	ops := winSCOps{
		now:            func() time.Time { return now },
		sleep:          func(d time.Duration) { now = now.Add(d) },
		isProcessAlive: func(int) bool { return alive },
		waitProcessExit: func(int, uint32) {
			if stopCalls > 0 {
				alive = false
			}
		},
		stop: func() error { stopCalls++; return nil },
		start: func() error {
			startCalls++
			if startCalls == 1 {
				return codedWinErr{winErrServiceDatabaseLocked, "locked"}
			}
			return codedWinErr{winErrServiceAlreadyRunning, "already started"}
		},
		classifyStartErr: classifyCodedWinErr,
		cleanupBackup:    func() { cleanupCalled++ },
		restoreBackup:    func() bool { restoreCalled++; return true },
	}

	if ok := runWinSCFallbackLoop(ops, 100, now.Add(45*time.Second)); !ok {
		t.Fatalf("expected sc.exe fallback to succeed")
	}
	if stopCalls != 1 || startCalls != 3 || cleanupCalled != 1 || restoreCalled != 0 {
		t.Fatalf("stop=%d start=%d cleanup=%d restore=%d, want 1/3/1/0", stopCalls, startCalls, cleanupCalled, restoreCalled)
	}
}

func TestParseWinSCQueryExOutput(t *testing.T) {
	runningOut := `
SERVICE_NAME: VitalsAgent
        TYPE               : 10  WIN32_OWN_PROCESS
        STATE              : 4  RUNNING
                                (STOPPABLE, NOT_PAUSABLE, ACCEPTS_SHUTDOWN)
        WIN32_EXIT_CODE    : 0  (0x0)
        PID                : 4820
`
	st, ok := parseWinSCQueryExOutput(runningOut)
	if !ok || st.State != winSvcRunning || st.ProcessID != 4820 {
		t.Fatalf("parse running = (%+v, %v), want Running pid=4820", st, ok)
	}

	stopPendingOut := "STATE : 3  STOP_PENDING\nPID : 100\n"
	st, ok = parseWinSCQueryExOutput(stopPendingOut)
	if !ok || st.State != winSvcStopPending || st.ProcessID != 100 {
		t.Fatalf("parse stop_pending = (%+v, %v)", st, ok)
	}

	stoppedOut := "STATE : 1  STOPPED\nPID : 0\n"
	st, ok = parseWinSCQueryExOutput(stoppedOut)
	if !ok || st.State != winSvcStopped || st.ProcessID != 0 {
		t.Fatalf("parse stopped = (%+v, %v)", st, ok)
	}

	if _, ok := parseWinSCQueryExOutput("FAILED 1060"); ok {
		t.Fatalf("expected error output not to parse as valid service state")
	}
}

func TestWinServiceRestartLoopRetriesStopAndQueryAndSkipsRollbackOnSCMLockOrAliveOldPID(t *testing.T) {
	t.Run("retries stop when initial stop fails and retries transient initial query error", func(t *testing.T) {
		now := time.Unix(1_700_000_000, 0)
		stopCalls := 0
		queryCalls := 0
		startCalls := 0
		cleanupCalled := 0
		stopped := false

		ops := winServiceOps{
			now:             func() time.Time { return now },
			sleep:           func(d time.Duration) { now = now.Add(d) },
			isProcessAlive:  func(int) bool { return !stopped },
			waitProcessExit: func(int, uint32) {},
			query: func() (winServiceStatus, error) {
				queryCalls++
				if queryCalls <= 2 {
					return winServiceStatus{}, errors.New("transient rpc error")
				}
				if !stopped {
					return winServiceStatus{State: winSvcRunning, ProcessID: 100}, nil
				}
				return winServiceStatus{State: winSvcStopped}, nil
			},
			stop: func() error {
				stopCalls++
				if stopCalls == 1 {
					return codedWinErr{winErrServiceCannotAcceptCtrl, "cannot accept ctrl"}
				}
				stopped = true
				return nil
			},
			start:            func() error { startCalls++; return nil },
			classifyStartErr: classifyCodedWinErr,
			cleanupBackup:    func() { cleanupCalled++ },
			restoreBackup:    func() bool { t.Fatalf("unexpected rollback"); return true },
		}

		got := runWinServiceRestartLoop(ops, 100, now.Add(90*time.Second))
		if got != winServiceRestartSucceeded {
			t.Fatalf("outcome = %v, want Succeeded", got)
		}
		if stopCalls != 2 || startCalls != 1 || cleanupCalled != 1 {
			t.Fatalf("stop=%d start=%d cleanup=%d, want 2/1/1", stopCalls, startCalls, cleanupCalled)
		}
	})

	t.Run("pure SCM DB lock 1055 never rolls back binary", func(t *testing.T) {
		now := time.Unix(1_700_000_000, 0)
		restoreCalled := 0
		startCalls := 0

		ops := winServiceOps{
			now:              func() time.Time { return now },
			sleep:            func(d time.Duration) { now = now.Add(d) },
			isProcessAlive:   func(int) bool { return false },
			waitProcessExit:  func(int, uint32) {},
			query:            func() (winServiceStatus, error) { return winServiceStatus{State: winSvcStopped}, nil },
			stop:             func() error { return nil },
			start:            func() error { startCalls++; return codedWinErr{winErrServiceDatabaseLocked, "scm db locked"} },
			classifyStartErr: classifyCodedWinErr,
			cleanupBackup:    func() {},
			restoreBackup:    func() bool { restoreCalled++; return true },
		}

		got := runWinServiceRestartLoop(ops, 0, now.Add(20*time.Second))
		if got != winServiceRestartAborted {
			t.Fatalf("outcome = %v, want Aborted (must not roll back on pure SCM DB lock)", got)
		}
		if restoreCalled != 0 || startCalls < 5 {
			t.Fatalf("restore=%d startCalls=%d, want 0 and >=5 retries", restoreCalled, startCalls)
		}
	})

	t.Run("does not roll back while oldPID is still alive", func(t *testing.T) {
		now := time.Unix(1_700_000_000, 0)
		restoreCalled := 0

		ops := winServiceOps{
			now:              func() time.Time { return now },
			sleep:            func(d time.Duration) { now = now.Add(d) },
			isProcessAlive:   func(int) bool { return true },
			waitProcessExit:  func(int, uint32) {},
			query:            func() (winServiceStatus, error) { return winServiceStatus{State: winSvcStopped}, nil },
			stop:             func() error { return nil },
			start:            func() error { return codedWinErr{193, "bad exe"} },
			classifyStartErr: classifyCodedWinErr,
			cleanupBackup:    func() {},
			restoreBackup:    func() bool { restoreCalled++; return true },
		}

		got := runWinServiceRestartLoop(ops, 100, now.Add(90*time.Second))
		if got != winServiceRestartAborted || restoreCalled != 0 {
			t.Fatalf("got=%v restore=%d, want Aborted/0 while oldPID alive", got, restoreCalled)
		}
	})
}

func TestWinSCFallbackLoopHandlesStopPending1056WithoutFalseSuccess(t *testing.T) {
	now := time.Unix(1_700_000_000, 0)
	queryStep := 0
	startCalls := 0
	cleanupCalled := 0
	restoreCalled := 0

	ops := winSCOps{
		now:             func() time.Time { return now },
		sleep:           func(d time.Duration) { now = now.Add(d) },
		isProcessAlive:  func(int) bool { return false }, // oldPID just exited
		waitProcessExit: func(int, uint32) {},
		query: func() (winServiceStatus, bool) {
			queryStep++
			switch {
			case queryStep == 1:
				// Pretend first pre-check returned Stopped, then race hit STOP_PENDING on 1056.
				return winServiceStatus{State: winSvcStopped}, true
			case queryStep <= 3:
				return winServiceStatus{State: winSvcStopPending}, true
			default:
				return winServiceStatus{State: winSvcStopped}, true
			}
		},
		stop: func() error { return nil },
		start: func() error {
			startCalls++
			if startCalls == 1 {
				// SCM still in STOP_PENDING right after oldPID exit -> returns 1056!
				return codedWinErr{winErrServiceAlreadyRunning, "stop pending"}
			}
			return nil
		},
		classifyStartErr: classifyCodedWinErr,
		cleanupBackup:    func() { cleanupCalled++ },
		restoreBackup:    func() bool { restoreCalled++; return true },
	}

	if ok := runWinSCFallbackLoop(ops, 200, now.Add(90*time.Second)); !ok {
		t.Fatalf("expected sc.exe fallback to wait out STOP_PENDING and start cleanly")
	}
	if startCalls != 2 || cleanupCalled != 1 || restoreCalled != 0 {
		t.Fatalf("startCalls=%d cleanup=%d restore=%d, want 2/1/0", startCalls, cleanupCalled, restoreCalled)
	}
}

func TestWindowsRestoreExecutableBackupPreservesTargetOnRestoreRenameFailure(t *testing.T) {
	origRename := renameFileFn
	origSleep := winRetrySleepFn
	defer func() {
		renameFileFn = origRename
		winRetrySleepFn = origSleep
		rememberReplacedExecutable("", "")
	}()
	winRetrySleepFn = func(time.Duration) {}

	dir := t.TempDir()
	target := filepath.Join(dir, "vitals-agent.exe")
	backup := target + ".backup"
	if err := os.WriteFile(target, []byte("new-bin"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(backup, []byte("old-bin"), 0o755); err != nil {
		t.Fatal(err)
	}
	rememberReplacedExecutable(target, backup)

	renameFileFn = func(oldPath, newPath string) error {
		if oldPath == backup && newPath == target {
			return os.ErrPermission
		}
		return os.Rename(oldPath, newPath)
	}

	if err := restoreExecutableBackupForOS("windows"); err == nil {
		t.Fatalf("expected restoreExecutableBackupForOS to fail when backup->target fails")
	}
	// Target MUST be rolled back from failedPath and NOT left missing on disk!
	if got, err := os.ReadFile(target); err != nil || string(got) != "new-bin" {
		t.Fatalf("expected target preserved on restore failure, got %q err=%v", got, err)
	}
}

func TestWindowsReplaceExecutableRetriesTransientRenameAndSurfacesRollbackError(t *testing.T) {
	origRename := renameFileFn
	origSleep := winRetrySleepFn
	defer func() {
		renameFileFn = origRename
		winRetrySleepFn = origSleep
	}()
	winRetrySleepFn = func(time.Duration) {}

	if got := binarySmokeTestTimeoutForOS("windows"); got != 30*time.Second {
		t.Fatalf("binarySmokeTestTimeoutForOS(windows) = %v, want 30s", got)
	}
	if got := binarySmokeTestTimeoutForOS("linux"); got != 5*time.Second {
		t.Fatalf("binarySmokeTestTimeoutForOS(linux) = %v, want 5s", got)
	}

	t.Run("transient lock on next->target succeeds after retry", func(t *testing.T) {
		dir := t.TempDir()
		target := filepath.Join(dir, "vitals-agent.exe")
		next := filepath.Join(dir, "vitals-agent.next.exe")
		if err := os.WriteFile(target, []byte("old-bin"), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(next, []byte("new-bin"), 0o755); err != nil {
			t.Fatal(err)
		}
		nextRenameAttempts := 0
		renameFileFn = func(oldPath, newPath string) error {
			if oldPath == next && newPath == target {
				nextRenameAttempts++
				if nextRenameAttempts < 3 {
					return os.ErrPermission
				}
			}
			return os.Rename(oldPath, newPath)
		}
		backup, err := replaceExecutableForOS("windows", target, next)
		if err != nil {
			t.Fatalf("replaceExecutableForOS failed: %v", err)
		}
		if nextRenameAttempts != 3 || backup != target+".backup" {
			t.Fatalf("nextRenameAttempts=%d backup=%q", nextRenameAttempts, backup)
		}
		if got, err := os.ReadFile(target); err != nil || string(got) != "new-bin" {
			t.Fatalf("target=%q err=%v", got, err)
		}
	})

	t.Run("persistent next->target failure retries rollback and preserves old binary", func(t *testing.T) {
		dir := t.TempDir()
		target := filepath.Join(dir, "vitals-agent.exe")
		next := filepath.Join(dir, "vitals-agent.next.exe")
		if err := os.WriteFile(target, []byte("old-bin"), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(next, []byte("new-bin"), 0o755); err != nil {
			t.Fatal(err)
		}
		rollbackAttempts := 0
		renameFileFn = func(oldPath, newPath string) error {
			if oldPath == next && newPath == target {
				return os.ErrPermission
			}
			if oldPath == target+".backup" && newPath == target {
				rollbackAttempts++
				if rollbackAttempts == 1 {
					return os.ErrPermission
				}
			}
			return os.Rename(oldPath, newPath)
		}
		if _, err := replaceExecutableForOS("windows", target, next); err == nil || strings.Contains(err.Error(), "回滚备份失败") {
			t.Fatalf("expected replace error without rollback failure, got %v", err)
		}
		if rollbackAttempts != 2 {
			t.Fatalf("rollbackAttempts=%d, want 2", rollbackAttempts)
		}
		if got, err := os.ReadFile(target); err != nil || string(got) != "old-bin" {
			t.Fatalf("expected old-bin restored at target, got %q err=%v", got, err)
		}
	})

	t.Run("rollback failure is explicitly surfaced in error", func(t *testing.T) {
		dir := t.TempDir()
		target := filepath.Join(dir, "vitals-agent.exe")
		next := filepath.Join(dir, "vitals-agent.next.exe")
		if err := os.WriteFile(target, []byte("old-bin"), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(next, []byte("new-bin"), 0o755); err != nil {
			t.Fatal(err)
		}
		renameFileFn = func(oldPath, newPath string) error {
			if oldPath == next && newPath == target {
				return os.ErrPermission
			}
			if oldPath == target+".backup" && newPath == target {
				return os.ErrPermission
			}
			return os.Rename(oldPath, newPath)
		}
		if _, err := replaceExecutableForOS("windows", target, next); err == nil || !strings.Contains(err.Error(), "回滚备份失败") {
			t.Fatalf("expected rollback failure surfaced in error, got %v", err)
		}
	})
}
