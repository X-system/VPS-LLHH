#!/bin/bash
set -Eeuo pipefail
export LLHH_COMPONENT=node
[[ $(id -u) == 0 ]] || { echo '请使用 root 执行。';exit 1; }
printf '\n  LLHH · 后台节点\n  ────────────────────────────\n'
if systemctl is-active --quiet vps-panel-worker.service;then printf '  ● 后台程序运行中\n';else printf '  ○ 后台程序未运行\n';fi
printf '\n  1  重新安装\n  2  彻底卸载\n  0  退出\n\n'
read -r -p '  请输入 [0-2]：' choice
case "$choice" in
 1) bash /usr/local/lib/vps-panel/app/apps/control-next/repair-node.sh;;
 2) read -r -p '  将清除本机 LLHH 数据，输入 DELETE 确认：' confirm
    [[ $confirm == DELETE ]] || exit 0
    /usr/local/lib/vps-panel/runtime/bin/node /usr/local/lib/vps-panel/app/src/uninstall.mjs --purge-data;;
 0)exit 0;;
 *)echo '  无效选项。';exit 1;;
esac
