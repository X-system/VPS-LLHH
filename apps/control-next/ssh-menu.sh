#!/bin/bash
set -Eeuo pipefail
export LLHH_COMPONENT=node
[[ $(id -u) == 0 ]] || { echo '请使用 root 执行。';exit 1; }
base=/usr/local/lib/vps-panel
maintenance(){ runuser -u vps-panel -- "$base/runtime/bin/node" "$base/app/apps/control-next/src/maintenance.mjs" "$@"; }
printf '\n  LLHH · 节点管理  0.1.0-test2\n  ──────────────────────────────\n'
if systemctl is-active --quiet vps-panel-worker.service;then printf '  ● 后台运行中\n';else printf '  ○ 后台未运行\n';fi
printf '\n  1  更新\n  2  重装 / 卸载\n  3  启动 / 停止\n  4  查看状态\n  0  退出\n\n'
read -r -p '  请输入 [0-4]：' choice
case "$choice" in
 1) printf '\n  › 正在从总控获取更新\n'
    stage=$(mktemp -d /var/tmp/llhh-update.XXXXXXXX)
    trap 'rm -rf -- "$stage"' EXIT
    chown vps-panel:vps-panel "$stage"
    maintenance download "$stage"
    bash "$base/app/apps/control-next/repair-node.sh" "$stage/package.tar.gz" "$stage/package.sha256";;
 2) printf '\n  1  重新安装（保留配置）\n  2  彻底卸载\n  0  返回\n\n'
    read -r -p '  请输入 [0-2]：' sub
    case "$sub" in
     1) bash "$base/app/apps/control-next/repair-node.sh";;
     2) read -r -p '  清除本机 LLHH 数据，输入 DELETE 确认：' confirm
        [[ $confirm == DELETE ]] || exit 0
        "$base/runtime/bin/node" "$base/app/src/uninstall.mjs" --purge-data;;
     0)exit 0;; *)echo '  无效选项。';exit 1;;
    esac;;
 3) printf '\n  1  启动\n  2  停止\n  0  返回\n\n'
    read -r -p '  请输入 [0-2]：' sub
    case "$sub" in
     1) systemctl enable --now vps-panel-agent.service vps-panel-auth.service
        maintenance start
        systemctl enable --now vps-panel-worker.service;;
     2) systemctl stop vps-panel-worker.service
        maintenance stop;;
     0)exit 0;; *)echo '  无效选项。';exit 1;;
    esac;;
 4) maintenance status;;
 0)exit 0;;
 *)echo '  无效选项。';exit 1;;
esac
