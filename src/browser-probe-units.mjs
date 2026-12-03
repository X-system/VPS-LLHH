export function browserProbeUnits(node = '/usr/local/lib/vps-panel/runtime/bin/node') {
  if (!['/usr/local/lib/vps-panel/runtime/bin/node','/usr/local/lib/llhh-controller/runtime/bin/node'].includes(node)) throw new Error('Node路径不正确');
  return {
    'llhh-browser-probe.socket': `[Unit]
Description=LLHH optional browser probe socket
[Socket]
ListenStream=/run/llhh-browser-probe/probe.sock
SocketUser=root
SocketGroup=vps-panel
SocketMode=0660
DirectoryMode=0755
RemoveOnStop=yes
[Install]
WantedBy=sockets.target
`,
    'llhh-browser-probe.service': `[Unit]
Description=LLHH isolated optional browser probe
Requires=llhh-browser-probe.socket
After=network-online.target llhh-browser-probe.socket
ConditionFileIsExecutable=/usr/bin/chromium
[Service]
Type=simple
User=vps-panel-probe
Group=vps-panel-probe
WorkingDirectory=/usr/local/lib/llhh-browser-probe
ExecStart=${node} /usr/local/lib/llhh-browser-probe/src/browser-probe-service.mjs
Environment=HOME=/run/llhh-browser-probe-work
Environment=TMPDIR=/run/llhh-browser-probe-work
RuntimeDirectory=llhh-browser-probe-work
RuntimeDirectoryMode=0700
NoNewPrivileges=yes
PrivateTmp=yes
ProtectHome=yes
ProtectSystem=strict
ReadWritePaths=/run/llhh-browser-probe-work
InaccessiblePaths=-/etc/vps-panel -/etc/llhh-controller -/etc/llhh-host -/var/lib/vps-panel -/var/lib/llhh-controller -/run/vps-panel -/run/llhh-controller
CapabilityBoundingSet=
AmbientCapabilities=
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictSUIDSGID=yes
LimitCORE=0
UMask=0077
MemoryMax=320M
TasksMax=128
OOMScoreAdjust=500
Nice=10
CPUQuota=60%
TimeoutStopSec=10
KillMode=control-group
Restart=on-failure
RestartSec=10
`,
  };
}

