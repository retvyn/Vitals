package cmdutil

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"log"
	"net"
	"net/netip"
	"net/url"
	"os"
	"os/signal"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unicode"
)

func EnvOrDefault(key, def string) string { return cmp.Or(strings.TrimSpace(os.Getenv(key)), def) }
func DefaultDataDir() string              { return "./data" }
func RunNoopService(string, string, time.Duration, func(context.Context) error) (bool, error) {
	return false, nil
}
func envParse[T any](key string, def T, parse func(string) (T, error), badFmt string) T {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		if parsed, err := parse(v); err == nil {
			return parsed
		} else {
			log.Printf(badFmt, key, v, err, def)
		}
	}
	return def
}
func EnvDuration(key string, def time.Duration) time.Duration {
	return envParse(key, def, time.ParseDuration, "警告: 环境变量 %s=%q 解析失败（%v），使用默认值 %s")
}
func EnvBool(key string, def bool) bool {
	return envParse(key, def, strconv.ParseBool, "警告: 环境变量 %s=%q 不是合法布尔值（%v），使用默认值 %v")
}
func ParseCommaList(raw string) []string {
	out := []string{}
	for p := range strings.SplitSeq(raw, ",") {
		if v := strings.TrimSpace(p); v != "" {
			out = append(out, v)
		}
	}
	return out
}
func DefaultHostname() string {
	h, _ := os.Hostname()
	return cmp.Or(h, "node")
}
func NormalizeListen(value string) string {
	if v := strings.TrimSpace(value); v == "" || strings.Contains(v, ":") {
		return v
	}
	return ":" + strings.TrimSpace(value)
}
func ValidateListen(flagName, value string) (string, error) {
	addr := NormalizeListen(value)
	if addr == "" {
		return "", nil
	}
	if _, port, err := net.SplitHostPort(addr); err != nil {
		return "", fmt.Errorf("-%s 值 %q 不是合法监听地址: %w", flagName, addr, err)
	} else if port != "" {
		if _, err := net.LookupPort("tcp", port); err != nil {
			return "", fmt.Errorf("-%s 值 %q 端口 %q 不是合法端口: %w", flagName, addr, port, err)
		}
	}
	return addr, nil
}
func MustListen(flagName, value string) string {
	addr, err := ValidateListen(flagName, value)
	if err != nil {
		log.Fatal(err)
	}
	return addr
}
func hasCtrlChar(s string) bool {
	return strings.ContainsFunc(s, func(r rune) bool { return r < 0x20 || r == 0x7f })
}
func isAllASCIIDigits(s string) bool {
	if s == "" {
		return false
	}
	for i := range len(s) {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

// NormalizeHTTPURL canonicalizes unbracketed IPv6 literals inside http(s) URLs
// (e.g. "http://2001:db8::1:25012" -> "http://[2001:db8::1]:25012",
// "https://2001:db8::1" -> "https://[2001:db8::1]") so IPv6-only hosts work
// seamlessly even when users omit square brackets.
func NormalizeHTTPURL(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || hasCtrlChar(trimmed) || strings.IndexFunc(trimmed, unicode.IsSpace) >= 0 {
		return trimmed
	}
	schemeLen := 0
	if len(trimmed) >= 7 && strings.EqualFold(trimmed[:7], "http://") {
		schemeLen = 7
	} else if len(trimmed) >= 8 && strings.EqualFold(trimmed[:8], "https://") {
		schemeLen = 8
	} else {
		return trimmed
	}
	rest := trimmed[schemeLen:]
	authEnd := strings.IndexAny(rest, "/?#")
	authority := rest
	suffix := ""
	if authEnd >= 0 {
		authority, suffix = rest[:authEnd], rest[authEnd:]
	}
	if authority == "" || strings.Contains(authority, "@") || strings.HasPrefix(authority, "[") || !strings.Contains(authority, ":") {
		return trimmed
	}
	if addr, err := netip.ParseAddr(authority); err == nil && addr.Is6() {
		return trimmed[:schemeLen] + "[" + authority + "]" + suffix
	}
	if idx := strings.LastIndexByte(authority, ':'); idx > 0 {
		hostPart, portPart := authority[:idx], authority[idx+1:]
		if isAllASCIIDigits(portPart) {
			if port, err := strconv.Atoi(portPart); err == nil && port >= 1 && port <= 65535 {
				if addr, err := netip.ParseAddr(hostPart); err == nil && addr.Is6() {
					return trimmed[:schemeLen] + "[" + hostPart + "]:" + portPart + suffix
				}
			}
		}
	}
	return trimmed
}

func ValidateHTTPURL(raw string) error {
	trimmed := NormalizeHTTPURL(raw)
	if trimmed == "" {
		return errors.New("URL 不能为空")
	}
	if hasCtrlChar(trimmed) || strings.IndexFunc(trimmed, unicode.IsSpace) >= 0 {
		return errors.New("URL 包含非法空白或控制字符")
	}
	u, err := url.Parse(trimmed)
	if err != nil {
		return fmt.Errorf("URL 格式无效: %w", err)
	}
	if !strings.EqualFold(u.Scheme, "http") && !strings.EqualFold(u.Scheme, "https") {
		return fmt.Errorf("URL 协议必须为 http 或 https (当前: %q)", u.Scheme)
	}
	if strings.TrimSpace(u.Hostname()) == "" {
		return errors.New("URL 缺少有效主机名")
	}
	if portStr := u.Port(); portStr != "" {
		if p, err := strconv.Atoi(portStr); err != nil || p < 1 || p > 65535 {
			return fmt.Errorf("URL 端口无效: %q", portStr)
		}
	}
	return nil
}
func ValidateMinDuration(flagName string, value, minVal time.Duration) error {
	if value <= 0 {
		return fmt.Errorf("-%s 必须大于 0 (当前: %s)", flagName, value)
	}
	if value < minVal {
		return fmt.Errorf("-%s 不能小于 %s (当前: %s)", flagName, minVal, value)
	}
	return nil
}
func ValidateAdminPath(path string) (string, error) {
	t := strings.TrimSpace(path)
	parsed, err := url.Parse(t)
	dec, ok := t, true
	for range 3 {
		next, uErr := url.PathUnescape(dec)
		if uErr != nil {
			ok = false
			break
		}
		if next == dec {
			break
		}
		dec = next
	}
	rawSegs := strings.Split(dec, "/")
	bad := t == "" || strings.HasPrefix(t, "//") || strings.ContainsAny(t, "?#") || hasCtrlChar(t) || strings.IndexFunc(t, unicode.IsSpace) >= 0 || (err == nil && parsed.Scheme != "") || !ok || strings.ContainsAny(dec, "?#") || hasCtrlChar(dec) || strings.IndexFunc(dec, unicode.IsSpace) >= 0 ||
		slices.ContainsFunc(rawSegs, func(s string) bool { return s == "." || s == ".." || strings.ContainsAny(s, ":\\") || hasCtrlChar(s) })
	segs := make([]string, 0, len(rawSegs))
	for _, s := range rawSegs {
		if s != "" {
			segs = append(segs, s)
		}
	}
	if bad || len(segs) == 0 {
		return "", errors.New("admin path invalid")
	}
	t = "/" + strings.Join(segs, "/")
	for _, p := range []string{"/api", "/assets", "/ws", "/dashboard"} {
		if t == p || strings.HasPrefix(t, p+"/") {
			return "", fmt.Errorf("admin path conflicts with %s", p)
		}
	}
	return t, nil
}
func RunApp(serviceFn func() (bool, error), run func(context.Context) error, ignoreCanceled bool, svcErrFmt, runErrFmt string) {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	forced := make(chan os.Signal, 2)
	signal.Notify(forced, os.Interrupt, syscall.SIGTERM)
	defer signal.Stop(forced)
	go func() {
		<-forced
		<-forced
		log.Fatalf("再次收到退出信号，强制终止")
	}()
	if handled, err := serviceFn(); handled && err != nil {
		log.Fatalf(svcErrFmt, err)
	} else if handled {
		return
	}
	if err := run(ctx); err != nil && (!ignoreCanceled || !errors.Is(err, context.Canceled)) {
		log.Fatalf(runErrFmt, err)
	}
}
