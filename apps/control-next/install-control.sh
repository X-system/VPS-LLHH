#!/bin/bash
set -Eeuo pipefail
umask 077
[[ $(id -u) == 0 ]] || { echo '请使用 root 执行。';exit 1; }
source_dir=${1:?请指定已校验的源码目录}
package=${2:?请指定已校验的安装包}
[[ $source_dir = /* && -f "$source_dir/install.sh" && -f "$package" ]] || { echo '缺少完整安装文件。';exit 1; }
communication_port=$(python3 - <<'PY'
import socket
for port in range(18446,18496):
 with socket.socket() as server:
  try:server.bind(('0.0.0.0',port));print(port);break
  except OSError:continue
else:raise SystemExit('没有可用的总控通信端口，请检查18446至18495端口')
PY
)
printf '\n  LLHH · 统一总控\n\n  › 安装总控运行环境\n'
LLHH_INSTALL_QUIET_ADDRESS=1 VPS_CONTROLLER_SOURCE_INSTALL=1 bash "$source_dir/install.sh" --source "$source_dir" --role controller
install -m 644 "$package" /usr/local/lib/llhh-controller/next-package.tar.gz
mkdir -p /etc/systemd/system/llhh-controller-web.service.d
cat >/etc/systemd/system/llhh-controller-web.service.d/next.conf <<'UNIT'
[Service]
Environment=LLHH_NEXT_CONTROL=1
Environment=LLHH_NEXT_PACKAGE=/usr/local/lib/llhh-controller/next-package.tar.gz
UNIT
printf 'Environment=LLHH_COMM_PORT=%s\n' "$communication_port" >>/etc/systemd/system/llhh-controller-web.service.d/next.conf
LLHH_COMPONENT=controller /usr/local/lib/llhh-controller/runtime/bin/node --input-type=module - "$communication_port" <<'JS'
import{createFirewall}from'/usr/local/lib/llhh-controller/app/src/firewall.mjs';await createFirewall().allowPort(Number(process.argv[2]),'tcp','llhh-controller-node-link');
JS
systemctl daemon-reload
systemctl restart llhh-controller-web.service
LLHH_COMPONENT=controller /usr/local/lib/llhh-controller/runtime/bin/node --input-type=module - <<'JS'
import{managementHealth}from'/usr/local/lib/llhh-controller/app/src/management-health.mjs';await managementHealth({attempts:30});
JS
systemctl is-active --quiet llhh-controller-web.service
printf '  ✓ 总控已启动 · 请在网页完成激活\n'
LLHH_COMPONENT=controller VPS_DATA_DIR=/var/lib/llhh-controller VPS_ORIGIN="$(sed -n 's/^VPS_ORIGIN=//p' /etc/llhh-controller/web.env)" /usr/local/lib/llhh-controller/runtime/bin/node /usr/local/lib/llhh-controller/app/src/cli.mjs address
