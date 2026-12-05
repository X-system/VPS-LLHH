#!/bin/bash
set -Eeuo pipefail
export LLHH_COMPONENT=node
[[ $(id -u) == 0 ]] || { echo '请使用 root 执行。';exit 1; }
base=/usr/local/lib/vps-panel
[[ -f "$base/app/apps/control-next/src/node.mjs" ]] || { echo '程序文件缺失，请重新获取总控安装命令。';exit 1; }
systemctl disable --now vps-panel-web.service vps-panel-worker.service vps-panel-ip-certificate.timer 2>/dev/null || true
cat >/etc/systemd/system/vps-panel-worker.service <<'UNIT'
[Unit]
Description=LLHH headless node and usage worker
After=network-online.target vps-panel-agent.service vps-panel-auth.service
Wants=network-online.target vps-panel-agent.service vps-panel-auth.service
StartLimitIntervalSec=0
[Service]
Type=simple
User=vps-panel
Group=vps-panel
Environment=VPS_DATA_DIR=/var/lib/vps-panel
WorkingDirectory=/usr/local/lib/vps-panel/app
ExecStart=/usr/local/lib/vps-panel/runtime/bin/node /usr/local/lib/vps-panel/app/apps/control-next/src/node.mjs
Restart=always
RestartSec=5
TimeoutStopSec=90
NoNewPrivileges=yes
PrivateTmp=yes
ProtectHome=yes
ProtectSystem=strict
ReadWritePaths=/var/lib/vps-panel
UMask=0077
[Install]
WantedBy=multi-user.target
UNIT
install -m 755 "$base/app/apps/control-next/ssh-menu.sh" /usr/local/bin/llhh
systemctl daemon-reload
started_ms=$(/usr/local/lib/vps-panel/runtime/bin/node -p 'Date.now()')
systemctl enable --now vps-panel-agent.service vps-panel-auth.service
if runuser -u vps-panel -- "$base/runtime/bin/node" --input-type=module -e "import{openStore}from'$base/app/src/store.mjs';const s=await openStore({directory:'/var/lib/vps-panel'});const stopped=s.get('next-local-stopped')||s.get('next-disconnected');s.close();process.exit(stopped?0:1)";then
 systemctl enable vps-panel-worker.service
 echo '  ✓ 程序已安装，保留主动停止或断开状态。'
 exit 0
fi
systemctl enable --now vps-panel-worker.service
for attempt in $(seq 1 30);do
 if runuser -u vps-panel -- "$base/runtime/bin/node" --input-type=module -e "import{openStore}from'$base/app/src/store.mjs';const s=await openStore({directory:'/var/lib/vps-panel'});const b=s.get('agent-binding'),contact=s.get('controller-binding')?.lastContact||0;s.close();process.exit(b&&contact>=Number(process.argv[1])?0:1)" "$started_ms";then
  systemctl is-active --quiet vps-panel-worker.service
  rm -f -- /var/lib/vps-panel/.bootstrap.json /var/lib/vps-panel/.activation.json
  echo '  ✓ 总控已确认接入，后台服务运行正常。'
  exit 0
 fi
 sleep 2
done
echo '总控尚未确认接入。请检查网络或运行 journalctl -u vps-panel-worker -n 30。' >&2
exit 1
