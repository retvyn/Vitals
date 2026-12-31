package updater

import (
	"bytes"
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	DefaultRepo                              = "retvyn/Vitals"
	defaultUserAgent                         = "Vitals-Updater"
	maxDownloadBytes                         = 512 * 1024 * 1024
	binarySmokeTestTimeout                   = 5 * time.Second
	windowsBinarySmokeTestTimeout            = 30 * time.Second
	maxSmokeOutputBytes                      = 4096
	checksumAssetName                        = "SHA256SUMS"
	KindServer                    Kind       = "server"
	KindAgent                     Kind       = "agent"
	DeployModeBinary              DeployMode = "binary"
	DeployModeDocker              DeployMode = "docker"
)

type (
	Kind         string
	DeployMode   string
	ReleaseAsset struct {
		Name        string `json:"name"`
		DownloadURL string `json:"download_url"`
		Size        int64  `json:"size"`
	}
	ReleaseInfo struct {
		CurrentVersion string         `json:"current_version"`
		LatestVersion  string         `json:"latest_version"`
		Tag            string         `json:"tag"`
		HTMLURL        string         `json:"html_url,omitempty"`
		PublishedAt    string         `json:"published_at,omitempty"`
		HasUpdate      bool           `json:"has_update"`
		AssetName      string         `json:"asset_name,omitempty"`
		DownloadURL    string         `json:"download_url,omitempty"`
		ChecksumURL    string         `json:"checksum_url,omitempty"`
		Assets         []ReleaseAsset `json:"assets,omitempty"`
	}
	Client struct {
		Repo, CurrentVersion, UserAgent, GOOS, GOARCH string
		Kind                                          Kind
		HTTPClient                                    *http.Client
	}
	comparableVersion struct {
		parts      [3]int
		prerelease []string
		valid      bool
	}
)

var (
	ErrUpdateInProgress        = errors.New("更新任务正在执行中")
	applyExecMu                sync.Mutex
	resolveExecutablePathFn    = resolveExecutablePath
	verifyBinaryFn             = verifyBinaryVersion
	replacedExeMu              sync.Mutex
	lastReplacedExecutablePath string
	lastBackupExecutablePath   string
	stopHookMu                 sync.Mutex
	stopHook                   func()
	semverRe                   = regexp.MustCompile(`^v?\s*([0-9]+)(?:\s*\.\s*([0-9]+))?(?:\s*\.\s*([0-9]+))?(?:-((?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+.*)?$`)
)

func SetStopHook(fn func()) {
	stopHookMu.Lock()
	stopHook = fn
	stopHookMu.Unlock()
}
func triggerStopHook() bool {
	stopHookMu.Lock()
	fn := stopHook
	stopHookMu.Unlock()
	if fn != nil {
		fn()
		return true
	}
	return false
}

func isAllowedUpdateHost(host string) bool {
	host = strings.ToLower(strings.TrimSpace(host))
	return host == "github.com" || strings.HasSuffix(host, ".githubusercontent.com")
}
func defaultUpdateCheckRedirect(req *http.Request, via []*http.Request) error {
	if len(via) >= 10 || req.URL.Scheme != "https" || req.URL.User != nil || (req.URL.Port() != "" && req.URL.Port() != "443") || !isAllowedUpdateHost(req.URL.Hostname()) {
		return fmt.Errorf("拒绝更新下载重定向: %s", req.URL)
	}
	return nil
}
func newDefaultHTTPClient() *http.Client {
	tr := &http.Transport{
		Proxy:                 http.ProxyFromEnvironment,
		DialContext:           (&net.Dialer{Timeout: 10 * time.Second, KeepAlive: 30 * time.Second}).DialContext,
		ForceAttemptHTTP2:     true,
		MaxIdleConns:          100,
		IdleConnTimeout:       90 * time.Second,
		TLSHandshakeTimeout:   10 * time.Second,
		ExpectContinueTimeout: 1 * time.Second,
		ResponseHeaderTimeout: 15 * time.Second,
	}
	return &http.Client{Transport: tr, CheckRedirect: defaultUpdateCheckRedirect}
}
func NewClient(repo string, kind Kind, currentVersion string) *Client {
	return &Client{Repo: cmp.Or(strings.TrimSpace(repo), DefaultRepo), Kind: kind, CurrentVersion: strings.TrimSpace(currentVersion), HTTPClient: newDefaultHTTPClient(), UserAgent: defaultUserAgent}
}
func resolveBuildMeta(compiled, envValue, fallback string) string {
	if compiled = strings.TrimSpace(compiled); compiled != "" && !strings.EqualFold(compiled, fallback) {
		return compiled
	}
	return cmp.Or(strings.TrimSpace(envValue), compiled, fallback)
}
func ResolveRuntimeVersion(c, env string) string { return resolveBuildMeta(c, env, "dev") }
func ResolveRuntimeCommit(c, env string) string  { return resolveBuildMeta(c, env, "none") }
func canSelfUpdate() bool                        { return DetectDeployMode() == DeployModeBinary }
func CanAgentSelfUpdate() bool                   { return canSelfUpdate() || canInContainerSelfUpdate() }
func canInContainerSelfUpdate() bool {
	if runtime.GOOS == "windows" || DetectDeployMode() != DeployModeDocker {
		return false
	}
	if exePath, err := resolveExecutablePathFn(); err == nil {
		if f, err := os.Open(exePath); err == nil {
			_ = f.Close()
			if tmp, err := os.CreateTemp(filepath.Dir(exePath), ".vitals-write-probe-*"); err == nil {
				_ = tmp.Close()
				_ = os.Remove(tmp.Name())
				return true
			}
		}
	}
	return false
}
func DetectDeployMode() DeployMode {
	switch strings.ToLower(strings.TrimSpace(os.Getenv("VITALS_DEPLOY_MODE"))) {
	case "docker", "container", "podman":
		return DeployModeDocker
	case "binary":
		return DeployModeBinary
	}
	if _, e1 := os.Stat("/.dockerenv"); e1 == nil || strings.TrimSpace(os.Getenv("container")) != "" {
		return DeployModeDocker
	}
	if _, e2 := os.Stat("/run/.containerenv"); e2 == nil {
		return DeployModeDocker
	}
	return DeployModeBinary
}
func DefaultUnsupportedUpdateMessage() string {
	if DetectDeployMode() == DeployModeDocker && !CanDockerManagedUpdate() {
		return "Docker 部署请挂载 /var/run/docker.sock 以启用后台一键更新；否则请拉取最新镜像并重建容器"
	}
	return ""
}
func DefaultAgentUnsupportedUpdateMessage() string {
	if DetectDeployMode() == DeployModeDocker && !canInContainerSelfUpdate() {
		return "Docker Agent 容器内二进制目录不可写，请保持 /app 可写以启用容器内原地热更新"
	}
	return ""
}
func (c *Client) CheckLatest(ctx context.Context) (ReleaseInfo, error) {
	return c.checkLatestGitHub(ctx)
}
func (c *Client) checkLatestGitHub(ctx context.Context) (ReleaseInfo, error) {
	var rel struct {
		TagName     string `json:"tag_name"`
		HTMLURL     string `json:"html_url"`
		PublishedAt string `json:"published_at"`
		Assets      []struct {
			Name               string `json:"name"`
			BrowserDownloadURL string `json:"browser_download_url"`
			Size               int64  `json:"size"`
		} `json:"assets"`
	}
	if err := c.fetch(ctx, 30*time.Second, fmt.Sprintf("https://api.github.com/repos/%s/releases/latest", c.Repo), "application/vnd.github+json", "获取最新 Release 失败", 1<<20, func(r io.Reader) error { return json.NewDecoder(r).Decode(&rel) }); err != nil {
		return ReleaseInfo{}, err
	}
	tag := strings.TrimSpace(rel.TagName)
	latest := strings.TrimPrefix(tag, "v")
	info := ReleaseInfo{CurrentVersion: c.CurrentVersion, LatestVersion: latest, Tag: tag, HTMLURL: strings.TrimSpace(rel.HTMLURL), PublishedAt: strings.TrimSpace(rel.PublishedAt), HasUpdate: HasVersionUpdate(c.CurrentVersion, latest), AssetName: assetNameFor(c.Kind, c.GOOS, c.GOARCH), Assets: make([]ReleaseAsset, 0, len(rel.Assets))}
	for _, a := range rel.Assets {
		info.Assets = append(info.Assets, ReleaseAsset{Name: a.Name, DownloadURL: a.BrowserDownloadURL, Size: a.Size})
		if a.Name == info.AssetName {
			info.DownloadURL = a.BrowserDownloadURL
		} else if a.Name == checksumAssetName {
			info.ChecksumURL = a.BrowserDownloadURL
		}
	}
	return info, nil
}

type releaseAssetPair struct {
	downloadURL string
	checksumURL string
}

func (c *Client) releaseAssetURLPair(tag, assetName string) releaseAssetPair {
	return releaseAssetPair{
		downloadURL: fmt.Sprintf("https://github.com/%s/releases/download/%s/%s", c.Repo, tag, assetName),
		checksumURL: fmt.Sprintf("https://github.com/%s/releases/download/%s/%s", c.Repo, tag, checksumAssetName),
	}
}
func (c *Client) ApplyReleaseAsset(ctx context.Context, expectedVersion, downloadURL, checksumURL string) error {
	if !applyExecMu.TryLock() {
		return ErrUpdateInProgress
	}
	defer applyExecMu.Unlock()
	if !canSelfUpdate() && !(c.Kind == KindAgent && canInContainerSelfUpdate()) {
		return fmt.Errorf("当前平台暂不支持自更新")
	}
	expectedVersion, downloadURL, checksumURL = strings.TrimSpace(expectedVersion), strings.TrimSpace(downloadURL), strings.TrimSpace(checksumURL)
	for _, req := range [][2]string{{expectedVersion, "缺少更新目标版本"}, {downloadURL, "缺少更新下载地址"}, {checksumURL, "缺少更新校验地址"}} {
		if req[0] == "" {
			return fmt.Errorf("%s", req[1])
		}
	}
	dlTag, err := c.validateReleaseAssetURLs(expectedVersion, downloadURL, checksumURL)
	if err != nil {
		return err
	}
	exePath, err := resolveExecutablePathFn()
	if err != nil {
		return err
	}
	exeInfo, err := os.Stat(exePath)
	if err != nil {
		return fmt.Errorf("读取当前二进制信息失败: %w", err)
	}
	exeDir := filepath.Dir(exePath)
	matches, _ := filepath.Glob(filepath.Join(exeDir, ".vitals-update-*"))
	for _, m := range matches {
		if info, err := os.Stat(m); err == nil && time.Since(info.ModTime()) > time.Hour {
			_ = os.RemoveAll(m)
		}
	}
	if runtime.GOOS == "windows" {
		for _, pattern := range []string{exePath + ".failed.*", exePath + ".old.*"} {
			if staleFiles, err := filepath.Glob(pattern); err == nil {
				for _, f := range staleFiles {
					_ = os.Remove(f)
				}
			}
		}
	}
	tmpDir, err := os.MkdirTemp(exeDir, ".vitals-update-*")
	if err != nil {
		return fmt.Errorf("创建更新临时目录失败: %w", err)
	}
	defer func() { _ = os.RemoveAll(tmpDir) }()
	assetName := assetNameFor(c.Kind, c.GOOS, c.GOARCH)
	pair := c.releaseAssetURLPair(dlTag, assetName)
	tmpBinary := filepath.Join(tmpDir, filepath.Base(exePath))
	sum := sha256.New()
	if err := c.fetch(ctx, 30*time.Minute, pair.downloadURL, "", "下载更新文件失败", maxDownloadBytes, func(r io.Reader) error {
		f, err := os.Create(tmpBinary)
		if err != nil {
			return fmt.Errorf("创建更新文件失败: %w", err)
		}
		return copyAndSyncFile(f, io.MultiWriter(f, sum), r, maxDownloadBytes)
	}); err != nil {
		return err
	}
	if err := c.fetch(ctx, 30*time.Second, pair.checksumURL, "", "下载校验文件失败", 1<<20, func(r io.Reader) error {
		data, err := io.ReadAll(r)
		if err != nil || len(data) > 1<<20 {
			return fmt.Errorf("读取校验文件失败或超过大小限制")
		}
		expected, err := lookupChecksum(string(data), assetName)
		if err == nil && !strings.EqualFold(expected, hex.EncodeToString(sum.Sum(nil))) {
			return fmt.Errorf("校验和不匹配")
		}
		return err
	}); err != nil {
		return err
	}
	if err := os.Chmod(tmpBinary, exeInfo.Mode().Perm()|0o100); err != nil {
		return fmt.Errorf("设置新二进制权限失败: %w", err)
	}
	if verifyBinaryFn != nil {
		if err := verifyBinaryFn(ctx, tmpBinary, expectedVersion); err != nil {
			return err
		}
	}
	backupPath, err := replaceExecutableForOS(runtime.GOOS, exePath, tmpBinary)
	if err != nil {
		return err
	}
	rememberReplacedExecutable(exePath, backupPath)
	return nil
}

type boundedBuffer struct {
	buf bytes.Buffer
	max int
}

func (b *boundedBuffer) Write(p []byte) (int, error) {
	if rem := b.max - b.buf.Len(); rem > 0 {
		if len(p) > rem {
			_, _ = b.buf.Write(p[:rem])
		} else {
			_, _ = b.buf.Write(p)
		}
	}
	return len(p), nil
}

func filteredExecEnv(extra ...string) []string {
	raw := os.Environ()
	env := make([]string, 0, len(raw)+len(extra))
	for _, e := range raw {
		k, _, ok := strings.Cut(e, "=")
		if !ok || (!strings.EqualFold(k, containerVersionEnvKey) && !strings.EqualFold(k, containerCommitEnvKey) && !strings.HasPrefix(strings.ToUpper(k), "VITALS_WINDOWS_RESTART_")) {
			env = append(env, e)
		}
	}
	return append(env, extra...)
}

func targetExecutableForRestart() (string, error) {
	if exePath := rememberedReplacedExecutablePath(); exePath != "" {
		return exePath, nil
	}
	return resolveExecutablePathFn()
}

func parseBinaryVersionFromOutput(output string) (string, bool) {
	fields := strings.Fields(strings.TrimSpace(output))
	if len(fields) >= 3 && strings.EqualFold(fields[0], "Vitals") && (strings.EqualFold(fields[1], "Agent") || strings.EqualFold(fields[1], "Server")) {
		if v := strings.TrimSpace(fields[2]); ValidReleaseVersion(v) {
			return v, true
		}
		return "", false
	}
	if len(fields) >= 1 && ValidReleaseVersion(fields[0]) {
		return fields[0], true
	}
	return "", false
}

func binarySmokeTestTimeoutForOS(goos string) time.Duration {
	if strings.EqualFold(strings.TrimSpace(goos), "windows") {
		return windowsBinarySmokeTestTimeout
	}
	return binarySmokeTestTimeout
}

func verifyBinaryVersion(ctx context.Context, path, expectedVersion string) error {
	if ctx == nil {
		ctx = context.Background()
	}
	smokeCtx, cancel := context.WithTimeout(ctx, binarySmokeTestTimeoutForOS(runtime.GOOS))
	defer cancel()
	var out *boundedBuffer
	var runErr error
	maxAttempts := 1
	if runtime.GOOS == "windows" {
		maxAttempts = 3
	}
	for attempt := range maxAttempts {
		cmd := exec.CommandContext(smokeCtx, path, "-version")
		configureSmokeTestCmd(cmd)
		cmd.Env = filteredExecEnv()
		out = &boundedBuffer{max: maxSmokeOutputBytes}
		cmd.Stdout = out
		cmd.Stderr = out
		runErr = cmd.Run()
		if runErr == nil || !isTransientWinExecErr(runErr) || smokeCtx.Err() != nil || attempt+1 >= maxAttempts {
			break
		}
		timer := time.NewTimer(winServiceRetryDelay(attempt))
		select {
		case <-smokeCtx.Done():
			timer.Stop()
		case <-timer.C:
		}
		if smokeCtx.Err() != nil {
			break
		}
	}
	if runErr != nil {
		if snippet := strings.TrimSpace(out.buf.String()); snippet != "" {
			return fmt.Errorf("新二进制预检失败: %w (输出: %s)", runErr, snippet)
		}
		return fmt.Errorf("新二进制预检失败: %w", runErr)
	}
	output := strings.TrimSpace(out.buf.String())
	if output == "" {
		return fmt.Errorf("新二进制预检失败: -version 输出为空")
	}
	if expected := strings.TrimSpace(expectedVersion); expected != "" && ValidReleaseVersion(expected) {
		gotVer, ok := parseBinaryVersionFromOutput(output)
		if !ok {
			return fmt.Errorf("新二进制预检失败: 无法从 -version 输出解析版本号 (%q)", output)
		}
		if !VersionsEqual(gotVer, expected) {
			return fmt.Errorf("新二进制预检版本不匹配: 实际 %s, 期望 %s", gotVer, expected)
		}
	}
	return nil
}
func (c *Client) ValidateReleaseAssetURLs(expectedVersion, downloadURL, checksumURL string) error {
	_, err := c.validateReleaseAssetURLs(expectedVersion, downloadURL, checksumURL)
	return err
}
func (c *Client) validateReleaseAssetURLs(expectedVersion, downloadURL, checksumURL string) (string, error) {
	dlTag, err := c.parseReleaseAssetTag(downloadURL, assetNameFor(c.Kind, c.GOOS, c.GOARCH))
	if err != nil {
		return "", fmt.Errorf("拒绝更新下载地址: %w", err)
	}
	csTag, err := c.parseReleaseAssetTag(checksumURL, checksumAssetName)
	if err != nil {
		return "", fmt.Errorf("拒绝更新校验地址: %w", err)
	}
	if dlTag != csTag || !VersionsEqual(dlTag, expectedVersion) {
		return "", fmt.Errorf("更新地址版本 %s 与校验地址 %s 或目标版本 %s 不一致", dlTag, csTag, expectedVersion)
	}
	return dlTag, nil
}
func (c *Client) parseReleaseAssetTag(rawURL, expectedAsset string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	owner, repo, ok := strings.Cut(strings.Trim(strings.TrimSpace(c.Repo), "/"), "/")
	if err != nil || u == nil {
		return "", fmt.Errorf("必须使用 %s 的标准 HTTPS GitHub release 地址", c.Repo)
	}
	host := strings.ToLower(strings.TrimSpace(u.Host))
	if u.Scheme != "https" || u.User != nil || host != "github.com" || u.RawQuery != "" || u.Fragment != "" || !ok || owner == "" || repo == "" {
		return "", fmt.Errorf("必须使用 %s 的标准 HTTPS GitHub release 地址", c.Repo)
	}
	rawSegs := strings.Split(strings.Trim(u.EscapedPath(), "/"), "/")
	segs := make([]string, len(rawSegs))
	for i, raw := range rawSegs {
		seg, err := url.PathUnescape(raw)
		if err != nil || seg == "" || seg == "." || seg == ".." || strings.ContainsAny(seg, `/\`) {
			return "", fmt.Errorf("release 地址路径包含非法片段")
		}
		segs[i] = seg
	}
	if len(segs) != 6 {
		return "", fmt.Errorf("必须指向 %s 的 release asset", c.Repo)
	}
	if !strings.EqualFold(segs[0], owner) || !strings.EqualFold(segs[1], repo) || segs[2] != "releases" || segs[3] != "download" || segs[5] != expectedAsset {
		return "", fmt.Errorf("必须指向 %s 的 %s asset", c.Repo, expectedAsset)
	}
	return segs[4], nil
}
func (c *Client) fetch(ctx context.Context, timeout time.Duration, rawURL, accept, errPrefix string, maxBytes int64, handle func(io.Reader) error) error {
	reqCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, rawURL, nil)
	if err != nil {
		return err
	}
	if accept != "" {
		req.Header.Set("Accept", accept)
	}
	req.Header.Set("User-Agent", cmp.Or(strings.TrimSpace(c.UserAgent), defaultUserAgent))
	resp, err := c.httpClient().Do(req)
	if err != nil {
		return fmt.Errorf("%s: %w", errPrefix, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		return fmt.Errorf("%s: %s", errPrefix, cmp.Or(strings.TrimSpace(string(body)), fmt.Sprintf("状态码 %d", resp.StatusCode)))
	}
	if resp.ContentLength > maxBytes {
		return fmt.Errorf("%s: 文件过大 (%d bytes)", errPrefix, resp.ContentLength)
	}
	return handle(io.LimitReader(resp.Body, maxBytes+1))
}

func lookupChecksum(contents, filename string) (string, error) {
	found := ""
	for line := range strings.SplitSeq(contents, "\n") {
		fields := strings.Fields(line)
		if len(fields) != 2 || strings.TrimPrefix(strings.TrimPrefix(fields[1], "*"), "./") != filename {
			continue
		}
		digest := strings.ToLower(strings.TrimSpace(fields[0]))
		if !isValidSHA256Hex(digest) {
			return "", fmt.Errorf("%s 的校验和格式无效", filename)
		}
		if found != "" && found != digest {
			return "", fmt.Errorf("校验文件中存在冲突的 %s 校验和", filename)
		}
		found = digest
	}
	if found == "" {
		return "", fmt.Errorf("未找到 %s 的校验和", filename)
	}
	return found, nil
}
func isValidSHA256Hex(v string) bool {
	_, err := hex.DecodeString(v)
	return len(v) == 64 && err == nil
}
func copyAndSyncFile(f *os.File, dst io.Writer, src io.Reader, maxBytes int64) error {
	if n, err := io.Copy(dst, src); err != nil {
		return cmp.Or(err, f.Close())
	} else if maxBytes > 0 && n > maxBytes {
		return cmp.Or(fmt.Errorf("更新文件超过大小限制"), f.Close())
	}
	return cmp.Or(f.Sync(), f.Close())
}
func syncDirForUpdate(dir string) {
	if runtime.GOOS != "windows" {
		if f, err := os.Open(dir); err == nil {
			_ = f.Sync()
			_ = f.Close()
		}
	}
}
func replaceExecutableForOS(goos, targetPath, nextPath string) (string, error) {
	dir, backupPath := filepath.Dir(targetPath), targetPath+".backup"
	if goos == "windows" {
		_ = os.Remove(backupPath)
		if _, err := os.Stat(backupPath); err == nil {
			backupPath = fmt.Sprintf("%s.old.%d", targetPath, os.Getpid())
			_ = os.Remove(backupPath)
			if _, err := os.Stat(backupPath); err == nil {
				backupPath = fmt.Sprintf("%s.old.%d.%d", targetPath, os.Getpid(), time.Now().UnixNano())
			}
		}
		if err := renameWithRetry(targetPath, backupPath, defaultWinRenameAttempts, isRetryableWinFileErr); err != nil {
			return "", fmt.Errorf("备份当前二进制失败: %w", err)
		}
		if err := renameWithRetry(nextPath, targetPath, defaultWinRenameAttempts, isRetryableWinFileErr); err != nil {
			if rbErr := renameWithRetry(backupPath, targetPath, defaultWinRollbackRenameAttempts, isRetryableWinFileErr); rbErr != nil {
				return "", fmt.Errorf("替换当前二进制失败: %w（回滚备份失败: %w）", err, rbErr)
			}
			return "", fmt.Errorf("替换当前二进制失败: %w", err)
		}
		return backupPath, nil
	}
	source, err := os.Open(targetPath)
	if err != nil {
		return "", fmt.Errorf("备份当前二进制失败: %w", err)
	}
	defer source.Close()
	info, err := source.Stat()
	if err != nil {
		return "", fmt.Errorf("备份当前二进制失败: %w", err)
	}
	tmp, err := os.CreateTemp(dir, "."+filepath.Base(backupPath)+".*.tmp")
	if err != nil {
		return "", fmt.Errorf("备份当前二进制失败: %w", err)
	}
	if err = tmp.Chmod(info.Mode().Perm()); err == nil {
		err = copyAndSyncFile(tmp, tmp, source, 0)
	} else {
		_ = tmp.Close()
	}
	if err == nil {
		err = os.Rename(tmp.Name(), backupPath)
	}
	if err != nil {
		_ = os.Remove(tmp.Name())
		return "", fmt.Errorf("备份当前二进制失败: %w", err)
	}
	if err := os.Rename(nextPath, targetPath); err != nil {
		return "", fmt.Errorf("替换当前二进制失败: %w", err)
	}
	syncDirForUpdate(dir)
	return backupPath, nil
}
func rememberReplacedExecutable(p, backup string) {
	replacedExeMu.Lock()
	lastReplacedExecutablePath, lastBackupExecutablePath = strings.TrimSpace(p), strings.TrimSpace(backup)
	replacedExeMu.Unlock()
}
func rememberedReplacedExecutablePath() string {
	replacedExeMu.Lock()
	defer replacedExeMu.Unlock()
	return lastReplacedExecutablePath
}
func rememberedBackupExecutablePath() string {
	replacedExeMu.Lock()
	defer replacedExeMu.Unlock()
	return lastBackupExecutablePath
}
func RestoreExecutableBackup() error { return restoreExecutableBackupForOS(runtime.GOOS) }
func restoreExecutableBackupForOS(goos string) error {
	replacedExeMu.Lock()
	targetPath, backupPath := lastReplacedExecutablePath, lastBackupExecutablePath
	replacedExeMu.Unlock()
	if targetPath == "" {
		return fmt.Errorf("未记录待恢复的二进制路径")
	}
	backupPath = cmp.Or(backupPath, targetPath+".backup")
	if goos == "windows" {
		failedPath := ""
		if _, statErr := os.Stat(targetPath); statErr == nil {
			failedPath = fmt.Sprintf("%s.failed.%d", targetPath, time.Now().UnixNano())
			if mvErr := renameWithRetry(targetPath, failedPath, defaultWinRenameAttempts, isRetryableWinFileErr); mvErr != nil {
				return fmt.Errorf("移开当前二进制失败: %w", mvErr)
			}
		} else if !os.IsNotExist(statErr) {
			return fmt.Errorf("检查当前二进制失败: %w", statErr)
		}
		if err := renameWithRetry(backupPath, targetPath, defaultWinRollbackRenameAttempts, isRetryableWinFileErr); err != nil {
			if failedPath != "" {
				if rbErr := renameWithRetry(failedPath, targetPath, defaultWinRollbackRenameAttempts, isRetryableWinFileErr); rbErr != nil {
					return fmt.Errorf("恢复二进制备份失败: %w（回退新二进制失败: %w）", err, rbErr)
				}
			}
			return fmt.Errorf("恢复二进制备份失败: %w", err)
		}
		if failedPath != "" {
			_ = os.Remove(failedPath)
		}
		rememberReplacedExecutable("", "")
		return nil
	}
	if err := os.Rename(backupPath, targetPath); err != nil {
		return fmt.Errorf("恢复二进制备份失败: %w", err)
	}
	syncDirForUpdate(filepath.Dir(targetPath))
	rememberReplacedExecutable("", "")
	return nil
}
func CleanupDockerExecutableBackup() {
	if exePath, err := resolveExecutablePathFn(); DetectDeployMode() == DeployModeDocker && err == nil {
		if err := os.Remove(exePath + ".backup"); err != nil && !os.IsNotExist(err) {
			log.Printf("清理容器内旧二进制备份 %s.backup 失败: %v", exePath, err)
		}
	}
}
func resolveExecutablePath() (string, error) {
	if exePath, err := os.Executable(); err != nil {
		return "", fmt.Errorf("获取当前可执行文件路径失败: %w", err)
	} else {
		return filepath.EvalSymlinks(exePath)
	}
}
func assetNameFor(kind Kind, goos, goarch string) string {
	goos, goarch = strings.ToLower(cmp.Or(strings.TrimSpace(goos), runtime.GOOS)), strings.ToLower(cmp.Or(strings.TrimSpace(goarch), runtime.GOARCH))
	if goarch == "arm" {
		goarch = "armv7"
	}
	if goos == "windows" {
		return fmt.Sprintf("vitals-%s-%s-%s.exe", kind, goos, goarch)
	}
	return fmt.Sprintf("vitals-%s-%s-%s", kind, goos, goarch)
}

func ValidReleaseVersion(version string) bool { return parseComparableVersion(version).valid }
func VersionsEqual(current, latest string) bool {
	current, latest = strings.TrimSpace(current), strings.TrimSpace(latest)
	if current == "" || latest == "" {
		return false
	}
	c, ok := compareVersions(current, latest)
	return current == latest || (ok && c == 0)
}
func HasVersionUpdate(current, latest string) bool {
	c, ok := compareVersions(current, latest)
	return ok && c < 0
}
func VersionCurrentOrNewer(current, latest string) bool {
	c, ok := compareVersions(current, latest)
	return VersionsEqual(current, latest) || (ok && c >= 0)
}
func compareVersions(a, b string) (int, bool) {
	va, vb := parseComparableVersion(a), parseComparableVersion(b)
	if !va.valid || !vb.valid {
		return 0, false
	}
	for i := range va.parts {
		if d := cmp.Compare(va.parts[i], vb.parts[i]); d != 0 {
			return d, true
		}
	}
	if len(va.prerelease) == 0 || len(vb.prerelease) == 0 {
		return cmp.Compare(len(vb.prerelease), len(va.prerelease)), true
	}
	for i := range min(len(va.prerelease), len(vb.prerelease)) {
		pa, pb := va.prerelease[i], vb.prerelease[i]
		if pa == pb {
			continue
		}
		an, errA := strconv.Atoi(pa)
		bn, errB := strconv.Atoi(pb)
		aNum, bNum := errA == nil && pa[0] != '-', errB == nil && pb[0] != '-'
		if aNum && bNum {
			return cmp.Compare(an, bn), true
		} else if aNum {
			return -1, true
		} else if bNum {
			return 1, true
		}
		return cmp.Compare(pa, pb), true
	}
	return cmp.Compare(len(va.prerelease), len(vb.prerelease)), true
}
func parseComparableVersion(value string) comparableVersion {
	m := semverRe.FindStringSubmatch(strings.TrimSpace(value))
	if m == nil {
		return comparableVersion{}
	}
	v := comparableVersion{valid: true}
	for i := range 3 {
		if n, err := strconv.Atoi(cmp.Or(m[i+1], "0")); err != nil {
			return comparableVersion{}
		} else {
			v.parts[i] = n
		}
	}
	if m[4] != "" {
		v.prerelease = strings.Split(m[4], ".")
	}
	return v
}
func (c *Client) httpClient() *http.Client {
	if c != nil && c.HTTPClient != nil {
		return c.HTTPClient
	}
	return newDefaultHTTPClient()
}
