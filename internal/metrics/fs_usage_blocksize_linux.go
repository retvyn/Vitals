//go:build linux

package metrics

import "syscall"

func statfsBlockSize(stat *syscall.Statfs_t) int64 {
	if stat == nil {
		return 0
	}
	if int64(stat.Frsize) > 0 { //nolint:unconvert // int32 on 32-bit linux arches (e.g. armv7)
		return int64(stat.Frsize) //nolint:unconvert // int32 on 32-bit linux arches (e.g. armv7)
	}
	return int64(stat.Bsize) //nolint:unconvert // int32 on 32-bit linux arches (e.g. armv7)
}
