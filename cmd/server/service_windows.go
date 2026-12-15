//go:build windows

package main

import "vitals/internal/cmdutil"

var maybeRunWindowsService = cmdutil.RunWindowsService
