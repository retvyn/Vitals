package main

import (
	"cmp"
	"context"
	"flag"
	"fmt"
	"log"
	"net"
	"os"
	"strings"
	"time"

	"vitals/internal/cmdutil"
	"vitals/internal/server"
	"vitals/internal/updater"
)

const (
	defaultServerPort = "25012"
	defaultPublicPort = "25013"
)

var Version, Commit, BuildTime = "dev", "none", "unknown"

func resolveServerListenAddrs(isDocker bool, listenRaw, publicListenRaw string, splitPort bool) (string, string, error) {
	if isDocker {
		if splitPort {
			return ":" + defaultServerPort, ":" + defaultPublicPort, nil
		}
		return ":" + defaultServerPort, "", nil
	}
	addr, err := cmdutil.ValidateListen("listen", cmp.Or(strings.TrimSpace(listenRaw), defaultServerPort))
	if err != nil {
		return "", "", err
	}
	if pubRaw := strings.TrimSpace(publicListenRaw); pubRaw != "" {
		pubAddr, err := cmdutil.ValidateListen("public-listen", pubRaw)
		if err != nil {
			return "", "", err
		}
		if pubAddr == addr {
			return "", "", fmt.Errorf("-public-listen (%s) 不能与 -listen (%s) 相同", pubAddr, addr)
		}
		return addr, pubAddr, nil
	}
	if !splitPort {
		return addr, "", nil
	}
	host, _, err := net.SplitHostPort(addr)
	if err != nil {
		return "", "", err
	}
	pubAddr := net.JoinHostPort(host, defaultPublicPort)
	if pubAddr == addr {
		return "", "", fmt.Errorf("-split-port 开启时默认公开端口 %s 与管理端监听地址 %s 冲突，请调整 -listen 或显式指定 -public-listen", defaultPublicPort, addr)
	}
	return addr, pubAddr, nil
}

func main() {
	if updater.MaybeRunWindowsRestartHelper() {
		return
	}
	if len(os.Args) > 1 && os.Args[1] == "docker-recreate-helper" {
		if err := updater.RunDockerRecreateHelper(context.Background()); err != nil {
			log.Fatalf("Docker helper 执行失败: %v", err)
		}
		return
	}
	var cfg server.Config
	showVersion := flag.Bool("version", false, "输出版本信息")
	initBootstrap := flag.Bool("init", false, "初始化数据目录并输出初始凭据")
	resetPassword := flag.Bool("reset-password", false, "重置管理员密码")
	listenFlag := flag.String("listen", cmdutil.EnvOrDefault("VITALS_LISTEN", defaultServerPort), "服务监听端口或地址（默认 25012；Docker 容器内固定为 25012）")
	splitPortFlag := flag.Bool("split-port", cmdutil.EnvBool("VITALS_SPLIT_PORT", false), "启用双端口硬隔离模式（开启后额外开放 25013 端口独立承载公开展示页与 Agent 接入）")
	publicListenFlag := flag.String("public-listen", cmdutil.EnvOrDefault("VITALS_PUBLIC_LISTEN", ""), "双端口模式下公开展示页与 Agent 监听端口（可选，直接填写端口号；Docker 容器内固定为 25013）")
	flag.StringVar(&cfg.DataDir, "data-dir", cmdutil.EnvOrDefault("VITALS_DATA_DIR", cmdutil.DefaultDataDir()), "数据目录")
	flag.BoolVar(&cfg.TrustedProxyHeaders, "trust-proxy-headers", cmdutil.EnvBool("VITALS_TRUST_PROXY_HEADERS", false), "信任反向代理设置的 X-Forwarded-* 头")
	flag.Parse()
	cfg.Version, cfg.Commit = updater.ResolveRuntimeVersion(Version, os.Getenv("VITALS_VERSION")), updater.ResolveRuntimeCommit(Commit, os.Getenv("VITALS_COMMIT"))
	if *showVersion {
		fmt.Printf("Vitals Server %s (commit %s, build %s)\n", cfg.Version, cfg.Commit, BuildTime)
		return
	}
	if *initBootstrap {
		res, err := server.InitBootstrapData(cfg.DataDir)
		if err != nil {
			log.Fatalf("初始化数据目录失败: %v", err)
		}
		fmt.Printf("admin_path=%s\nadmin_user=%s\n", res.AdminPath, res.AdminUser)
		if res.AdminPass != "" {
			fmt.Printf("admin_pass=%s\n", res.AdminPass)
		}
		return
	}
	if *resetPassword {
		res, err := server.ResetAdminPassword(cfg.DataDir)
		if err != nil {
			log.Fatalf("重置密码失败: %v", err)
		}
		fmt.Printf("管理员账号: %s\n管理员新密码: %s\n管理后台路径: %s\n", res.AdminUser, res.AdminPass, res.AdminPath)
		return
	}
	isDocker := updater.DetectDeployMode() == updater.DeployModeDocker
	addr, pubAddr, err := resolveServerListenAddrs(isDocker, *listenFlag, *publicListenFlag, *splitPortFlag)
	if err != nil {
		log.Fatal(err)
	}
	cfg.Addr, cfg.PublicAddr = addr, pubAddr
	run := func(ctx context.Context) error { return server.Run(ctx, cfg) }
	cmdutil.RunApp(func() (bool, error) {
		return cmdutil.RunService("VitalsServer", "服务", 30*time.Second, run)
	}, run, false, "服务启动失败: %v", "服务启动失败: %v")
}
