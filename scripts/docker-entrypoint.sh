#!/bin/sh
# 容器入口：按需同步容器时区，然后直接以当前容器运行用户（由 Docker / Compose 控制）启动主程序。
set -eu

if [ -n "${TZ:-}" ] && [ "$(id -u)" -eq 0 ]; then
	case "${TZ}" in
		/* | *..*) ;;
		*)
			if [ -f "/usr/share/zoneinfo/${TZ}" ] && [ -w /etc ]; then
				ln -snf "/usr/share/zoneinfo/${TZ}" /etc/localtime 2>/dev/null || true
				printf '%s\n' "${TZ}" >/etc/timezone 2>/dev/null || true
			fi
			;;
	esac
fi

exec /app/vitals "$@"
