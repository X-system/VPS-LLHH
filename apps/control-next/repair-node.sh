#!/bin/bash
set -Eeuo pipefail
export LLHH_COMPONENT=node
umask 077
[[ $(id -u) == 0 ]] || { echo '请使用 root 执行。';exit 1; }
base=/usr/local/lib/vps-panel
[[ -f "$base/node-package.tar.gz" && -f "$base/node-package.sha256" ]] || { echo '本机安装包缺失，请从总控重新获取安装命令。';exit 1; }
printf '\n  › 校验本机安装包\n'
printf '%s  %s\n' "$(cat "$base/node-package.sha256")" "$base/node-package.tar.gz" | sha256sum -c -
stage=$(mktemp -d /var/tmp/llhh-repair.XXXXXXXX)
trap 'rm -rf -- "$stage"' EXIT
tar -xzf "$base/node-package.tar.gz" -C "$stage"
# The private staging directory is created under umask 077. Only this public
# application tree is made readable before copying it to the service account.
chmod -R a+rX "$stage"
printf '  ✓ 安装包已验证\n  › 重新安装后台程序\n'
systemctl stop vps-panel-worker.service vps-panel-agent.service vps-panel-auth.service
cp -a "$stage/." "$base/app/"
bash "$base/app/apps/control-next/install-node.sh"
printf '  ✓ 重新安装完成，数据与服务器身份已保留\n'
