package cmdutil

import (
	"bytes"
	"context"
	"log"
	"os"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestEnvOrDefault(t *testing.T) {
	const key = "VITALS_TEST_CMDUTIL_STR"
	t.Setenv(key, "")
	if got := EnvOrDefault(key, "fallback"); got != "fallback" {
		t.Fatalf("empty env = %q, want %q", got, "fallback")
	}
	t.Setenv(key, "   \t ")
	if got := EnvOrDefault(key, "fallback"); got != "fallback" {
		t.Fatalf("whitespace env = %q, want %q", got, "fallback")
	}
	t.Setenv(key, "  value-1  ")
	if got := EnvOrDefault(key, "fallback"); got != "value-1" {
		t.Fatalf("trimmed env = %q, want %q", got, "value-1")
	}
}

func TestEnvDurationValidAndMalformedLogsWarning(t *testing.T) {
	const key = "VITALS_TEST_CMDUTIL_DUR"
	var buf bytes.Buffer
	origOut := log.Writer()
	log.SetOutput(&buf)
	defer log.SetOutput(origOut)

	t.Setenv(key, "")
	if got := EnvDuration(key, 3*time.Second); got != 3*time.Second {
		t.Fatalf("empty env = %v, want 3s", got)
	}
	if buf.Len() != 0 {
		t.Fatalf("expected no warning for unset env, got %q", buf.String())
	}

	t.Setenv(key, " 750ms ")
	if got := EnvDuration(key, 3*time.Second); got != 750*time.Millisecond {
		t.Fatalf("valid env = %v, want 750ms", got)
	}
	if buf.Len() != 0 {
		t.Fatalf("expected no warning for valid duration, got %q", buf.String())
	}

	t.Setenv(key, "not-a-duration")
	if got := EnvDuration(key, 3*time.Second); got != 3*time.Second {
		t.Fatalf("malformed env = %v, want fallback 3s", got)
	}
	if !strings.Contains(buf.String(), key) || !strings.Contains(buf.String(), "not-a-duration") {
		t.Fatalf("expected explicit warning mentioning %s and invalid value, got %q", key, buf.String())
	}
}

func TestEnvBoolValidAndMalformedLogsWarning(t *testing.T) {
	const key = "VITALS_TEST_CMDUTIL_BOOL"
	var buf bytes.Buffer
	origOut := log.Writer()
	log.SetOutput(&buf)
	defer log.SetOutput(origOut)

	t.Setenv(key, "")
	if got := EnvBool(key, true); !got {
		t.Fatalf("empty env = %v, want true", got)
	}

	for _, tc := range []struct {
		raw  string
		def  bool
		want bool
	}{
		{"true", false, true},
		{"1", false, true},
		{"  FALSE  ", true, false},
		{"0", true, false},
	} {
		buf.Reset()
		t.Setenv(key, tc.raw)
		if got := EnvBool(key, tc.def); got != tc.want {
			t.Fatalf("EnvBool(%q, %v) = %v, want %v", tc.raw, tc.def, got, tc.want)
		}
		if buf.Len() != 0 {
			t.Fatalf("expected no warning for valid bool %q, got %q", tc.raw, buf.String())
		}
	}

	buf.Reset()
	t.Setenv(key, "definitely-not-bool")
	if got := EnvBool(key, true); !got {
		t.Fatalf("malformed bool should return default true, got %v", got)
	}
	if !strings.Contains(buf.String(), key) || !strings.Contains(buf.String(), "definitely-not-bool") {
		t.Fatalf("expected explicit warning for malformed bool, got %q", buf.String())
	}
}

func TestDefaultHelpersAndParseCommaList(t *testing.T) {
	t.Parallel()

	if got := DefaultDataDir(); got != "./data" {
		t.Fatalf("DefaultDataDir() = %q, want ./data", got)
	}
	if handled, err := RunNoopService("svc", "desc", time.Second, nil); handled || err != nil {
		t.Fatalf("RunNoopService() = (%v, %v), want (false, nil)", handled, err)
	}
	if host := DefaultHostname(); host == "" {
		t.Fatalf("DefaultHostname() returned empty string")
	} else if osHost, err := os.Hostname(); err == nil && osHost != "" && host != osHost {
		t.Fatalf("DefaultHostname() = %q, want %q", host, osHost)
	}

	for _, tc := range []struct {
		raw  string
		want []string
	}{
		{"", []string{}},
		{" , ,  ", []string{}},
		{"eth0", []string{"eth0"}},
		{" eth0, wg0 , ,ens3 ", []string{"eth0", "wg0", "ens3"}},
	} {
		if got := ParseCommaList(tc.raw); !slices.Equal(got, tc.want) {
			t.Fatalf("ParseCommaList(%q) = %v, want %v", tc.raw, got, tc.want)
		}
	}
}

func TestNormalizeAndValidateListen(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		raw, wantNorm string
		wantErr       bool
	}{
		{"", "", false},
		{"   ", "", false},
		{"25012", ":25012", false},
		{" 8080 ", ":8080", false},
		{":25012", ":25012", false},
		{"127.0.0.1:25012", "127.0.0.1:25012", false},
		{"[::1]:25012", "[::1]:25012", false},
		{"127.0.0.1:", "127.0.0.1:", false},
		{"::1:8080", "::1:8080", true},
		{"127.0.0.1:not-a-valid-service-port-xyz", "127.0.0.1:not-a-valid-service-port-xyz", true},
		{"[bad-ipv6:8080", "[bad-ipv6:8080", true},
	} {
		if norm := NormalizeListen(tc.raw); norm != tc.wantNorm {
			t.Fatalf("NormalizeListen(%q) = %q, want %q", tc.raw, norm, tc.wantNorm)
		}
		got, err := ValidateListen("listen", tc.raw)
		if tc.wantErr {
			if err == nil {
				t.Fatalf("ValidateListen(%q) unexpectedly succeeded with %q", tc.raw, got)
			}
			continue
		}
		if err != nil || got != tc.wantNorm {
			t.Fatalf("ValidateListen(%q) = (%q, %v), want (%q, nil)", tc.raw, got, err, tc.wantNorm)
		}
		if must := MustListen("listen", tc.raw); must != tc.wantNorm {
			t.Fatalf("MustListen(%q) = %q, want %q", tc.raw, must, tc.wantNorm)
		}
	}
}

func TestValidateHTTPURL(t *testing.T) {
	t.Parallel()

	valid := []string{
		"http://127.0.0.1:25012",
		"https://monitor.example.com",
		"https://monitor.example.com/subpath",
		"HTTP://LOCALHOST:8080/",
		"https://[::1]:443",
		"http://::1:25012",
		"http://240e:390:100::1:25012",
		"https://2001:db8::1",
		"https://2001:db8::1/status",
		"  https://monitor.example.com:8443/cm  ",
	}
	for _, raw := range valid {
		if err := ValidateHTTPURL(raw); err != nil {
			t.Fatalf("ValidateHTTPURL(%q) unexpected error: %v", raw, err)
		}
	}

	for _, tc := range []struct {
		raw, want string
	}{
		{"http://::1:25012", "http://[::1]:25012"},
		{"http://240e:390:100::1:25012", "http://[240e:390:100::1]:25012"},
		{"https://2001:db8::1", "https://[2001:db8::1]"},
		{"https://2001:db8::1/sub", "https://[2001:db8::1]/sub"},
		{"https://[2001:db8::1]:25012", "https://[2001:db8::1]:25012"},
		{"http://127.0.0.1:25012", "http://127.0.0.1:25012"},
	} {
		if got := NormalizeHTTPURL(tc.raw); got != tc.want {
			t.Fatalf("NormalizeHTTPURL(%q) = %q, want %q", tc.raw, got, tc.want)
		}
	}

	invalid := []string{
		"",
		"   ",
		"monitor.example.com",
		"ftp://monitor.example.com",
		"ws://monitor.example.com",
		"http://",
		"https:///only-path",
		"http://:8080",
		"http://monitor.example.com:99999",
		"http://monitor.example.com:0",
		"http://monitor.example.com/with space",
		"http://monitor.example.com/\x00",
		"://bad-url",
	}
	for _, raw := range invalid {
		if err := ValidateHTTPURL(raw); err == nil {
			t.Fatalf("ValidateHTTPURL(%q) expected error, got nil", raw)
		}
	}
}

func TestValidateMinDuration(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		val, minVal time.Duration
		wantErr     bool
	}{
		{200 * time.Millisecond, 200 * time.Millisecond, false},
		{time.Second, 200 * time.Millisecond, false},
		{0, 200 * time.Millisecond, true},
		{-time.Second, 200 * time.Millisecond, true},
		{199 * time.Millisecond, 200 * time.Millisecond, true},
		{time.Millisecond, 200 * time.Millisecond, true},
	} {
		err := ValidateMinDuration("interval", tc.val, tc.minVal)
		if tc.wantErr && err == nil {
			t.Fatalf("ValidateMinDuration(%v, %v) expected error", tc.val, tc.minVal)
		}
		if !tc.wantErr && err != nil {
			t.Fatalf("ValidateMinDuration(%v, %v) unexpected error: %v", tc.val, tc.minVal, err)
		}
	}
}

func TestValidateAdminPath(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		raw, want string
	}{
		{"admin", "/admin"},
		{"/admin", "/admin"},
		{" /my-panel/v2/ ", "/my-panel/v2"},
		{"secret_entry", "/secret_entry"},
		{"/api-panel", "/api-panel"},
	} {
		got, err := ValidateAdminPath(tc.raw)
		if err != nil || got != tc.want {
			t.Fatalf("ValidateAdminPath(%q) = (%q, %v), want (%q, nil)", tc.raw, got, err, tc.want)
		}
	}

	invalid := []string{
		"",
		"   ",
		"/",
		"///",
		"//evil.example.com/admin",
		"http://example.com/admin",
		"/api",
		"/api/v1",
		"/assets",
		"/assets/app.js",
		"/ws",
		"/ws/live",
		"/dashboard",
		"/dashboard/nodes",
		"/../secret",
		"/./admin",
		"/admin?x=1",
		"/admin#frag",
		"/admin space",
		"/admin\x00x",
		"/admin\\win",
		"/admin:port",
		"/%zz",
		"/%2e%2e/secret",
	}
	for _, raw := range invalid {
		if got, err := ValidateAdminPath(raw); err == nil {
			t.Fatalf("ValidateAdminPath(%q) expected error, got %q", raw, got)
		}
	}
}

func TestRunAppLifecycleBranches(t *testing.T) {
	t.Parallel()

	t.Run("service handled skips run", func(t *testing.T) {
		t.Parallel()
		runCalled := false
		RunApp(
			func() (bool, error) { return true, nil },
			func(context.Context) error { runCalled = true; return nil },
			false,
			"svc: %v",
			"run: %v",
		)
		if runCalled {
			t.Fatalf("expected run not called when serviceFn handled execution")
		}
	})

	t.Run("normal run completion", func(t *testing.T) {
		t.Parallel()
		var gotCtx context.Context
		RunApp(
			func() (bool, error) { return false, nil },
			func(ctx context.Context) error { gotCtx = ctx; return nil },
			false,
			"svc: %v",
			"run: %v",
		)
		if gotCtx == nil {
			t.Fatalf("expected non-nil context passed to run")
		}
	})

	t.Run("ignoreCanceled suppresses context.Canceled", func(t *testing.T) {
		t.Parallel()
		RunApp(
			func() (bool, error) { return false, nil },
			func(context.Context) error { return context.Canceled },
			true,
			"svc: %v",
			"run: %v",
		)
	})
}
