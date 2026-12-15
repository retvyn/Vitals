package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"os"
	"strings"
	"time"

	"vitals/internal/agent"
	"vitals/internal/cmdutil"
	"vitals/internal/updater"
)

var Version, Commit, BuildTime = "dev", "none", "unknown"

const minAgentInterval = 200 * time.Millisecond

func validateAgentStartupConfig(cfg *agent.Config) error {
	if strings.TrimSpace(cfg.ServerURL) == "" {
		return fmt.Errorf("必须指定 Agent 接入地址: -server-url 或 VITALS_SERVER_URL")
	}
	cfg.ServerURL = cmdutil.NormalizeHTTPURL(cfg.ServerURL)
	if err := cmdutil.ValidateHTTPURL(cfg.ServerURL); err != nil {
		return fmt.Errorf("-server-url / VITALS_SERVER_URL 配置无效 (%q): %w", cfg.ServerURL, err)
	}
	if err := cmdutil.ValidateMinDuration("interval", cfg.Interval, minAgentInterval); err != nil {
		return fmt.Errorf("采样间隔配置无效: %w", err)
	}
	return nil
}

func main() {
	if updater.MaybeRunWindowsRestartHelper() {
		return
	}
	var cfg agent.Config
	showVersion := flag.Bool("version", false, "输出版本信息")
	registerOnly := flag.Bool("register", false, "仅向服务端注册并输出本节点专属 Agent Token")
	flag.StringVar(&cfg.ServerURL, "server-url", cmdutil.EnvOrDefault("VITALS_SERVER_URL", ""), "Agent 接入地址（public 入口）")
	flag.DurationVar(&cfg.Interval, "interval", cmdutil.EnvDuration("VITALS_INTERVAL", time.Second), "采样间隔")
	nodeID := flag.String("node-id", cmdutil.EnvOrDefault("VITALS_NODE_ID", ""), "节点 ID")
	flag.StringVar(&cfg.AgentToken, "agent-token", cmdutil.EnvOrDefault("VITALS_AGENT_TOKEN", ""), "Agent Token")
	flag.BoolVar(&cfg.DisableUpdate, "disable-update", cmdutil.EnvBool("VITALS_DISABLE_UPDATE", false), "禁用服务端下发的 Agent 远程更新")
	flag.BoolVar(&cfg.AllowPrivateRemoteTests, "allow-private-remote-tests", cmdutil.EnvBool("VITALS_ALLOW_PRIVATE_REMOTE_TESTS", false), "允许服务端下发内网网络测试目标")
	netIface := flag.String("net-iface", cmdutil.EnvOrDefault("VITALS_NET_IFACE", ""), "采集指定网卡(逗号分隔)")
	flag.Parse()
	cfg.AgentVersion = updater.ResolveRuntimeVersion(Version, os.Getenv("VITALS_VERSION"))
	if *showVersion {
		fmt.Printf("Vitals Agent %s (commit %s, build %s)\n", cfg.AgentVersion, updater.ResolveRuntimeCommit(Commit, os.Getenv("VITALS_COMMIT")), BuildTime)
		return
	}
	if err := validateAgentStartupConfig(&cfg); err != nil {
		log.Fatal(err)
	}
	isDocker := updater.DetectDeployMode() == updater.DeployModeDocker
	if isDocker {
		cfg.HostRoot = "/host"
	}
	var err error
	if cfg.NodeID, err = agent.ResolveOrCreateNodeIDWithOptions(agent.NodeIDOptions{Explicit: *nodeID, IsDocker: isDocker, HostRoot: cfg.HostRoot}); err != nil {
		log.Fatalf("初始化节点 ID 失败: %v", err)
	}
	if *registerOnly {
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		tok, regErr := agent.RegisterOnce(ctx, cfg)
		if regErr != nil {
			log.Fatalf("节点注册失败: %v", regErr)
		}
		fmt.Println(tok)
		return
	}
	cfg.NetIfaces = cmdutil.ParseCommaList(*netIface)
	run := func(ctx context.Context) error { return agent.Run(ctx, cfg) }
	cmdutil.RunApp(func() (bool, error) {
		return cmdutil.RunService("VitalsAgent", "Agent ", 20*time.Second, run)
	}, run, true, "Agent 服务启动失败: %v", "Agent 运行失败: %v")
}
