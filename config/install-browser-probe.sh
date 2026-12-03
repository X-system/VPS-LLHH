#!/usr/bin/env bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
export NEEDRESTART_MODE=l
trap 'echo "IPIP可选检测组件安装或更新失败；面板与宝塔检测可继续使用，共享依赖保留。" >&2' ERR
# Optional node-side component. Enable its socket only after successful installation.
[[ ${EUID} == 0 ]] || { echo '请以root运行独立浏览器检测安装器。'; exit 1; }
BROWSER_PROBE_MEMORY_KB=$(awk '/^MemTotal:/{print $2}' /proc/meminfo)
if [[ ! $BROWSER_PROBE_MEMORY_KB =~ ^[0-9]+$ || $BROWSER_PROBE_MEMORY_KB -lt 786432 ]]; then
  echo '服务器内存不足768MB，跳过IPIP浏览器检测；面板和宝塔检测继续可用。'
  exit 0
fi
command -v apt-get >/dev/null || { echo '当前仅支持带apt的Debian/Ubuntu，未修改系统。'; exit 1; }
SOURCE_ROOT=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
BROWSER_PROBE_BASE=/usr/local/lib/llhh-browser-probe
BROWSER_PROBE_NODE=/usr/local/lib/vps-panel/runtime/bin/node
[[ -x $BROWSER_PROBE_NODE ]] || { echo '没有找到现有面板Node运行时。'; exit 1; }
BROWSER_PROBE_RUNTIME_BIN=$(dirname -- "$BROWSER_PROBE_NODE")
export PATH="$BROWSER_PROBE_RUNTIME_BIN:$PATH"
BROWSER_PROBE_NPM=$(command -v npm || true)
[[ -n $BROWSER_PROBE_NPM ]] || { echo '面板运行时及系统PATH中均未找到npm，未安装。'; exit 1; }
[[ $($BROWSER_PROBE_NODE -p 'process.versions.node.split(".")[0]') == 24 ]] || { echo '需要Node24。'; exit 1; }
getent group vps-panel >/dev/null || { echo '缺少vps-panel组，未安装。'; exit 1; }
for BROWSER_PROBE_FILE in browser-probe-protocol.mjs browser-probe-service.mjs ipip-probes.mjs browser-probe-units.mjs; do
  [[ -f $SOURCE_ROOT/src/$BROWSER_PROBE_FILE ]] || { echo "缺少源文件：$BROWSER_PROBE_FILE"; exit 1; }
done
[[ ! -L $BROWSER_PROBE_BASE ]] || { echo '安装路径不能为符号链接。'; exit 1; }
if id vps-panel-probe >/dev/null 2>&1; then
  [[ $(id -nG vps-panel-probe) == vps-panel-probe ]] || { echo '检测用户已有额外组，拒绝安装。'; exit 1; }
  BROWSER_PROBE_PASSWD=$(getent passwd vps-panel-probe)
  [[ $BROWSER_PROBE_PASSWD == *:/nonexistent:/usr/sbin/nologin ]] || { echo '检测用户不是本组件的禁登录账户，拒绝安装。'; exit 1; }
else
  useradd --system --user-group --home-dir /nonexistent --shell /usr/sbin/nologin vps-panel-probe
fi
install -d -m 0755 "$BROWSER_PROBE_BASE"
"$BROWSER_PROBE_NODE" --input-type=module - "$BROWSER_PROBE_BASE" <<'JS'
import {execFileSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
const uid=Number(execFileSync('/usr/bin/id',['-u','vps-panel-probe'],{encoding:'utf8'}));
const gid=Number(execFileSync('/usr/bin/id',['-g','vps-panel-probe'],{encoding:'utf8'}));
if(!Number.isInteger(uid)||uid<1||!Number.isInteger(gid)||gid<1)throw Error('检测账户身份不正确');
writeFileSync(process.argv[2]+'/ownership.json',JSON.stringify({format:'llhh-browser-probe-v1',uid,gid}),{mode:0o600});
JS
if [[ ! -x /usr/bin/chromium ]]; then
# Wait for existing apt/dpkg users without removing lock files.
echo '等待系统软件包锁（最多120秒）'
timeout 125 python3 - <<'PY'
import fcntl,time,pathlib
end=time.monotonic()+120
while True:
    locked=False
    for name in ['/var/lib/dpkg/lock-frontend','/var/lib/dpkg/lock','/var/lib/apt/lists/lock','/var/cache/apt/archives/lock']:
        try:
            with open(name,'r+') as handle:
                fcntl.lockf(handle,fcntl.LOCK_EX|fcntl.LOCK_NB)
                fcntl.lockf(handle,fcntl.LOCK_UN)
        except FileNotFoundError: pass
        except BlockingIOError: locked=True
    if not locked:break
    if time.monotonic()>=end:raise SystemExit('等待软件包锁超时，未启用IPIP检测')
    time.sleep(1)
PY
echo '[1/4] 更新软件包目录（最多180秒）'
timeout 180 apt-get -o DPkg::Lock::Timeout=120 update
echo '[2/4] 安装系统Chromium与证书（最多600秒）'
timeout 600 apt-get -o DPkg::Lock::Timeout=120 install -y --no-install-recommends chromium ca-certificates
else
 echo '[1/4][2/4] 已有系统Chromium，保留共享安装，无需重复安装。'
fi
[[ -x /usr/bin/chromium ]] || { echo '系统Chromium安装失败。'; exit 1; }
install -d -m 0755 "$BROWSER_PROBE_BASE/src"
for BROWSER_PROBE_FILE in browser-probe-protocol.mjs browser-probe-service.mjs ipip-probes.mjs; do
  install -m 0644 "$SOURCE_ROOT/src/$BROWSER_PROBE_FILE" "$BROWSER_PROBE_BASE/src/$BROWSER_PROBE_FILE"
done
printf '%s\n' '{"private":true,"type":"module","dependencies":{"playwright-core":"1.65.1"}}' > "$BROWSER_PROBE_BASE/package.json"
echo '[3/4] 安装固定浏览器控制依赖（最多300秒）'
(cd "$BROWSER_PROBE_BASE" && timeout 300 "$BROWSER_PROBE_NPM" install --omit=dev --ignore-scripts --no-audit --no-fund)
"$BROWSER_PROBE_NODE" --input-type=module - "$SOURCE_ROOT/src/browser-probe-units.mjs" "$BROWSER_PROBE_NODE" <<'JS'
import {pathToFileURL} from 'node:url';
import {writeFile} from 'node:fs/promises';
const {browserProbeUnits}=await import(pathToFileURL(process.argv[2]));
for(const [name,text] of Object.entries(browserProbeUnits(process.argv[3]))) await writeFile('/etc/systemd/system/'+name,text,{mode:0o644});
JS
echo '[4/4] 启用独立检测socket（浏览器按需启动）'
systemctl daemon-reload
systemctl stop llhh-browser-probe.socket llhh-browser-probe.service
systemctl enable --now llhh-browser-probe.socket
systemctl is-active --quiet llhh-browser-probe.socket
echo 'IPIP独立浏览器组件已安装，检测socket已启用；检测进程按需启动，空闲自动退出。'
