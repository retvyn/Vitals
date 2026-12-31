package updater

import (
	"errors"
	"os"
	"strconv"
	"strings"
	"time"
)

const (
	winErrAccessDenied            uint32 = 5
	winErrGenFailure              uint32 = 31
	winErrSharingViolation        uint32 = 32
	winErrLockViolation           uint32 = 33
	winErrBusy                    uint32 = 170
	winErrIOPending               uint32 = 997
	winErrServiceRequestTimeout   uint32 = 1053
	winErrServiceDatabaseLocked   uint32 = 1055
	winErrServiceAlreadyRunning   uint32 = 1056
	winErrServiceDisabled         uint32 = 1058
	winErrServiceDoesNotExist     uint32 = 1060
	winErrServiceCannotAcceptCtrl uint32 = 1061
	winErrServiceNotActive        uint32 = 1062
	winErrServiceLogonFailed      uint32 = 1069
	winErrServiceMarkedForDelete  uint32 = 1072
	winErrUserMappedFile          uint32 = 1224

	defaultWinRenameAttempts          = 6
	defaultWinRollbackRenameAttempts  = 8
	defaultWinSCMTransientMaxAttempts = 16
	defaultWinSCMOtherMaxAttempts     = 2
	defaultWinSCFallbackMaxAttempts   = 10
)

type winServiceStartAction uint8

const (
	winServiceStartRetry winServiceStartAction = iota
	winServiceStartSCMTransient
	winServiceStartAlreadyRunning
	winServiceStartPermanentSCMError
	winServiceStartOtherFailure
)

type winServiceState uint8

const (
	winSvcOther winServiceState = iota
	winSvcStopped
	winSvcStartPending
	winSvcStopPending
	winSvcRunning
)

type winServiceStatus struct {
	State     winServiceState
	ProcessID uint32
}

type winServiceRestartOutcome uint8

const (
	winServiceRestartSucceeded winServiceRestartOutcome = iota
	winServiceRestartRolledBack
	winServiceRestartAborted
	winServiceRestartFallbackSC
)

type winServiceOps struct {
	now              func() time.Time
	sleep            func(time.Duration)
	isProcessAlive   func(pid int) bool
	waitProcessExit  func(pid int, timeoutMs uint32)
	query            func() (winServiceStatus, error)
	stop             func() error
	start            func() error
	classifyStartErr func(error) winServiceStartAction
	cleanupBackup    func()
	restoreBackup    func() bool
}

type winSCOps struct {
	now              func() time.Time
	sleep            func(time.Duration)
	isProcessAlive   func(pid int) bool
	waitProcessExit  func(pid int, timeoutMs uint32)
	query            func() (winServiceStatus, bool)
	stop             func() error
	start            func() error
	classifyStartErr func(error) winServiceStartAction
	cleanupBackup    func()
	restoreBackup    func() bool
}

var (
	renameFileFn    = os.Rename
	winRetrySleepFn = time.Sleep
)

func classifyWinServiceStartCode(code uint32) winServiceStartAction {
	switch code {
	case winErrServiceAlreadyRunning:
		return winServiceStartAlreadyRunning
	case winErrServiceDisabled, winErrServiceDoesNotExist, winErrServiceMarkedForDelete, winErrServiceLogonFailed:
		return winServiceStartPermanentSCMError
	case winErrServiceDatabaseLocked, winErrServiceCannotAcceptCtrl:
		return winServiceStartSCMTransient
	case winErrServiceRequestTimeout,
		winErrSharingViolation,
		winErrLockViolation,
		winErrAccessDenied,
		winErrBusy,
		winErrGenFailure,
		winErrIOPending,
		winErrUserMappedFile:
		return winServiceStartRetry
	default:
		return winServiceStartOtherFailure
	}
}

func isTransientWinFileCode(code uint32) bool {
	switch code {
	case winErrAccessDenied, winErrSharingViolation, winErrLockViolation, winErrBusy, winErrGenFailure, winErrIOPending, winErrUserMappedFile:
		return true
	default:
		return false
	}
}

func parseWinSCQueryExOutput(output string) (winServiceStatus, bool) {
	var st winServiceStatus
	hasState := false
	for line := range strings.SplitSeq(output, "\n") {
		key, val, ok := strings.Cut(line, ":")
		if !ok {
			continue
		}
		keyUp := strings.ToUpper(strings.TrimSpace(key))
		fields := strings.Fields(strings.TrimSpace(val))
		if len(fields) == 0 {
			continue
		}
		if keyUp == "PID" {
			if pid, err := strconv.ParseUint(fields[0], 10, 32); err == nil {
				st.ProcessID = uint32(pid)
			}
			continue
		}
		if !hasState {
			stateToken := ""
			if len(fields) >= 2 {
				stateToken = strings.ToUpper(fields[1])
			}
			switch stateToken {
			case "STOPPED":
				st.State, hasState = winSvcStopped, true
				continue
			case "START_PENDING":
				st.State, hasState = winSvcStartPending, true
				continue
			case "STOP_PENDING":
				st.State, hasState = winSvcStopPending, true
				continue
			case "RUNNING":
				st.State, hasState = winSvcRunning, true
				continue
			}
			if keyUp == "STATE" {
				switch fields[0] {
				case "1":
					st.State, hasState = winSvcStopped, true
				case "2":
					st.State, hasState = winSvcStartPending, true
				case "3":
					st.State, hasState = winSvcStopPending, true
				case "4":
					st.State, hasState = winSvcRunning, true
				default:
					st.State, hasState = winSvcOther, true
				}
			}
		}
	}
	return st, hasState
}

func winFileRetryDelay(attempt int) time.Duration {
	switch {
	case attempt <= 0:
		return 100 * time.Millisecond
	case attempt == 1:
		return 200 * time.Millisecond
	case attempt == 2:
		return 400 * time.Millisecond
	case attempt == 3:
		return 600 * time.Millisecond
	default:
		return 1000 * time.Millisecond
	}
}

func winServiceRetryDelay(attempt int) time.Duration {
	switch {
	case attempt <= 0:
		return 500 * time.Millisecond
	case attempt == 1:
		return 1000 * time.Millisecond
	case attempt == 2:
		return 1500 * time.Millisecond
	case attempt == 3:
		return 2000 * time.Millisecond
	default:
		return 3000 * time.Millisecond
	}
}

func renameWithRetry(oldPath, newPath string, maxAttempts int, isRetryable func(error) bool) error {
	if maxAttempts < 1 {
		maxAttempts = 1
	}
	var lastErr error
	for attempt := range maxAttempts {
		lastErr = renameFileFn(oldPath, newPath)
		if lastErr == nil {
			return nil
		}
		if errors.Is(lastErr, os.ErrNotExist) || (isRetryable != nil && !isRetryable(lastErr)) {
			return lastErr
		}
		if attempt+1 < maxAttempts {
			winRetrySleepFn(winFileRetryDelay(attempt))
		}
	}
	return lastErr
}

func isNewWinServiceProcess(st winServiceStatus, oldPID int) bool {
	return oldPID <= 0 || (st.ProcessID != 0 && st.ProcessID != uint32(oldPID))
}

func runWinServiceRestartLoop(ops winServiceOps, oldPID int, deadline time.Time) winServiceRestartOutcome {
	stopSent := false
	if oldPID > 0 && ops.isProcessAlive(oldPID) {
		if err := ops.stop(); err == nil {
			stopSent = true
		}
	}

	transientFailures := 0
	scmLockFailures := 0
	otherFailures := 0
	rollbackEligibleFailures := 0
	queryFailures := 0
	startAttempted := false
	seenStartPendingNewPID := false
	exhaustedStartRetries := false

	for ops.now().Before(deadline) {
		st, err := ops.query()
		if err != nil {
			queryFailures++
			if queryFailures >= 3 {
				return winServiceRestartFallbackSC
			}
			ops.sleep(300 * time.Millisecond)
			continue
		}
		queryFailures = 0

		switch st.State {
		case winSvcRunning:
			if isNewWinServiceProcess(st, oldPID) {
				ops.cleanupBackup()
				return winServiceRestartSucceeded
			}
			if !stopSent {
				if err := ops.stop(); err == nil {
					stopSent = true
				}
			}
			ops.sleep(300 * time.Millisecond)
		case winSvcStartPending:
			if oldPID <= 0 || (st.ProcessID != 0 && st.ProcessID != uint32(oldPID)) {
				seenStartPendingNewPID = true
			}
			ops.sleep(300 * time.Millisecond)
		case winSvcStopped:
			ops.waitProcessExit(oldPID, 5_000)
			startAttempted = true
			err := ops.start()
			if err == nil {
				ops.cleanupBackup()
				return winServiceRestartSucceeded
			}
			switch ops.classifyStartErr(err) {
			case winServiceStartAlreadyRunning:
				ops.sleep(300 * time.Millisecond)
			case winServiceStartPermanentSCMError:
				return winServiceRestartAborted
			case winServiceStartSCMTransient:
				scmLockFailures++
				ops.sleep(winServiceRetryDelay(scmLockFailures - 1))
			case winServiceStartRetry:
				transientFailures++
				rollbackEligibleFailures++
				if transientFailures >= defaultWinSCMTransientMaxAttempts {
					exhaustedStartRetries = true
				} else {
					ops.sleep(winServiceRetryDelay(transientFailures - 1))
				}
			default:
				otherFailures++
				rollbackEligibleFailures++
				if otherFailures >= defaultWinSCMOtherMaxAttempts {
					exhaustedStartRetries = true
				} else {
					ops.sleep(winServiceRetryDelay(otherFailures - 1))
				}
			}
			if exhaustedStartRetries {
				goto finalize
			}
		default:
			ops.sleep(300 * time.Millisecond)
		}
	}

finalize:
	// Final state check before considering rollback: SCM recovery or slow cold start may have succeeded.
	if st, err := ops.query(); err == nil {
		if st.State == winSvcRunning && isNewWinServiceProcess(st, oldPID) {
			ops.cleanupBackup()
			return winServiceRestartSucceeded
		}
		if st.State == winSvcStartPending && (seenStartPendingNewPID || (st.ProcessID != 0 && st.ProcessID != uint32(oldPID))) {
			return winServiceRestartSucceeded
		}
	}

	if !startAttempted || rollbackEligibleFailures == 0 || (oldPID > 0 && ops.isProcessAlive(oldPID)) {
		return winServiceRestartAborted
	}

	if ops.restoreBackup() {
		for attempt := range 3 {
			err := ops.start()
			if err == nil || ops.classifyStartErr(err) == winServiceStartAlreadyRunning {
				return winServiceRestartRolledBack
			}
			if attempt < 2 {
				ops.sleep(time.Second)
			}
		}
	}
	return winServiceRestartRolledBack
}

func runWinSCFallbackLoop(ops winSCOps, oldPID int, deadline time.Time) bool {
	if oldPID > 0 && ops.isProcessAlive(oldPID) {
		_ = ops.stop()
		ops.waitProcessExit(oldPID, 15_000)
	}

	transientFailures := 0
	scmLockFailures := 0
	otherFailures := 0
	rollbackEligibleFailures := 0
	consecutiveUnverifiedAlreadyRunning := 0
	seenStartPendingNewPID := false

	for ops.now().Before(deadline) {
		if ops.query != nil {
			if st, ok := ops.query(); ok {
				switch st.State {
				case winSvcRunning:
					if isNewWinServiceProcess(st, oldPID) {
						ops.cleanupBackup()
						return true
					}
					_ = ops.stop()
					ops.waitProcessExit(oldPID, 5_000)
					ops.sleep(300 * time.Millisecond)
					continue
				case winSvcStartPending:
					if oldPID <= 0 || (st.ProcessID != 0 && st.ProcessID != uint32(oldPID)) {
						seenStartPendingNewPID = true
					}
					ops.sleep(300 * time.Millisecond)
					continue
				case winSvcStopPending:
					if oldPID > 0 && ops.isProcessAlive(oldPID) {
						ops.waitProcessExit(oldPID, 2_000)
					}
					ops.sleep(300 * time.Millisecond)
					continue
				case winSvcStopped, winSvcOther:
				}
			}
		}

		if oldPID > 0 && ops.isProcessAlive(oldPID) {
			ops.waitProcessExit(oldPID, 2_000)
		}
		err := ops.start()
		if err == nil {
			ops.cleanupBackup()
			return true
		}
		switch ops.classifyStartErr(err) {
		case winServiceStartAlreadyRunning:
			if ops.query != nil {
				if st, ok := ops.query(); ok {
					if st.State == winSvcRunning && isNewWinServiceProcess(st, oldPID) {
						ops.cleanupBackup()
						return true
					}
					if st.State == winSvcStartPending && (oldPID <= 0 || (st.ProcessID != 0 && st.ProcessID != uint32(oldPID))) {
						seenStartPendingNewPID = true
					} else if st.State == winSvcRunning {
						_ = ops.stop()
						ops.waitProcessExit(oldPID, 5_000)
					}
					ops.sleep(300 * time.Millisecond)
					continue
				}
			}
			if oldPID > 0 && ops.isProcessAlive(oldPID) {
				consecutiveUnverifiedAlreadyRunning = 0
				_ = ops.stop()
				ops.waitProcessExit(oldPID, 5_000)
				ops.sleep(500 * time.Millisecond)
				continue
			}
			// Without query confirmation, 1056 immediately after oldPID exits can mean SCM is still in STOP_PENDING.
			// Require a second consecutive 1056 after waiting before treating the new service as running.
			consecutiveUnverifiedAlreadyRunning++
			if consecutiveUnverifiedAlreadyRunning >= 2 {
				ops.cleanupBackup()
				return true
			}
			ops.sleep(time.Second)
		case winServiceStartPermanentSCMError:
			return false
		case winServiceStartSCMTransient:
			consecutiveUnverifiedAlreadyRunning = 0
			scmLockFailures++
			ops.sleep(winServiceRetryDelay(scmLockFailures - 1))
		case winServiceStartRetry:
			consecutiveUnverifiedAlreadyRunning = 0
			transientFailures++
			rollbackEligibleFailures++
			if transientFailures >= defaultWinSCFallbackMaxAttempts {
				goto finalize
			}
			ops.sleep(winServiceRetryDelay(transientFailures - 1))
		default:
			consecutiveUnverifiedAlreadyRunning = 0
			otherFailures++
			rollbackEligibleFailures++
			if otherFailures >= defaultWinSCMOtherMaxAttempts {
				goto finalize
			}
			ops.sleep(winServiceRetryDelay(otherFailures - 1))
		}
	}

finalize:
	if ops.query != nil {
		if st, ok := ops.query(); ok {
			if st.State == winSvcRunning && isNewWinServiceProcess(st, oldPID) {
				ops.cleanupBackup()
				return true
			}
			if st.State == winSvcStartPending && (seenStartPendingNewPID || (st.ProcessID != 0 && st.ProcessID != uint32(oldPID))) {
				return true
			}
		}
	}

	if rollbackEligibleFailures == 0 || (oldPID > 0 && ops.isProcessAlive(oldPID)) {
		return false
	}

	if ops.restoreBackup() {
		for attempt := range 3 {
			err := ops.start()
			if err == nil || ops.classifyStartErr(err) == winServiceStartAlreadyRunning {
				return true
			}
			if attempt < 2 {
				ops.sleep(time.Second)
			}
		}
	}
	return false
}
