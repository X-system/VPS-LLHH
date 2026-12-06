#!/bin/bash
set -Eeuo pipefail
umask 077
trap 'printf "\n[LLHH] 安装未完成，步骤：%s；退出码：%s。修复原因后可重新运行安装命令。\n" "$step" "$?" >&2' ERR
step=验证环境
[[ $(id -u) == 0 ]] || { echo '请使用 root 执行。';exit 1; }
JOIN_B64='@@JOIN@@'
EXPECTED='@@CHECKSUM@@'
if [[ -x /usr/local/lib/vps-panel/runtime/bin/node && -f /var/lib/vps-panel/panel.sqlite ]];then
 /usr/local/lib/vps-panel/runtime/bin/node --input-type=module - <<'CHECK_BINDING'
import{DatabaseSync}from'node:sqlite';
const db=new DatabaseSync('/var/lib/vps-panel/panel.sqlite',{readOnly:true});
try{
 const get=key=>{const row=db.prepare('SELECT value FROM config WHERE key=?').get(key);return row?JSON.parse(row.value):null;};
 if(get('agent-binding')||get('next-disconnected')){
  console.error('本机已接入总控或已断开。更新、保留配置重装请运行 llhh；重新接入请先卸载，再使用新命令。');
  process.exitCode=1;
 }
}finally{db.close();}
CHECK_BINDING
fi
printf '\n  LLHH · 后台服务器接入  0.1.0-test2\n\n  › 验证环境\n'
[[ $(uname -s) == Linux && $(uname -m) == x86_64 ]] || { echo '目前支持 Debian 12 amd64。';exit 1; }
source /etc/os-release
[[ $ID == debian && ( $VERSION_ID == 12 || ( $VERSION_ID == 13 && ${VPS_INSTALL_TEST_DEBIAN13:-0} == 1 ) ) ]] || { echo '目前支持 Debian 12 amd64，未修改系统软件源。';exit 1; }
command -v systemctl >/dev/null && [[ -d /run/systemd/system ]] || { echo '系统未运行 systemd，无法安装后台服务。';exit 1; }
export DEBIAN_FRONTEND=noninteractive
apt-get -qq -o Acquire::Retries=3 -o Acquire::http::Timeout=20 -o Acquire::https::Timeout=20 -o DPkg::Lock::Timeout=600 update --error-on=any
apt-get -qq -y -o DPkg::Lock::Timeout=600 --no-remove install python3 curl ca-certificates tar
stage=$(mktemp -d /var/tmp/llhh-next.XXXXXXXX)
trap 'rm -rf -- "$stage"' EXIT
export JOIN_B64
readarray -t values < <(python3 - <<'PY'
import os,json,base64
j=json.loads(base64.b64decode(os.environ['JOIN_B64']))
assert j['role'] in ('relay','exit')
print(j['origin']);print(j['invite']['id']+'.'+j['invite']['secret']);print(j['role'])
PY
)
origin=${values[0]};auth=${values[1]};role=${values[2]}
step=下载安装包
printf '  ✓ 环境已就绪\n  › 下载并校验程序\n'
curl -fsSL --retry 2 -H "Authorization: Bearer $auth" "$origin/machine/v2/package" -o "$stage/package.tar.gz"
printf '%s  %s\n' "$EXPECTED" "$stage/package.tar.gz" | sha256sum -c -
python3 - "$stage/package.tar.gz" "$stage/app" <<'PY'
import tarfile,pathlib,sys
target=pathlib.Path(sys.argv[2]);target.mkdir()
with tarfile.open(sys.argv[1]) as archive:
 members=archive.getmembers();seen=set()
 for m in members:
  p=pathlib.PurePosixPath(m.name)
  if p.is_absolute() or '..' in p.parts or '\\' in m.name or not (m.isfile() or m.isdir()) or m.name in seen:raise ValueError('安装包文件路径不安全')
  seen.add(m.name)
 archive.extractall(target)
PY
step=安装后台服务
printf '  ✓ 程序校验通过\n  › 安装后台服务\n'
LLHH_HEADLESS_NODE=1 bash "$stage/app/install.sh" --source "$stage/app" --role "$role"
install -m 600 "$stage/package.tar.gz" /usr/local/lib/vps-panel/node-package.tar.gz
printf '%s\n' "$EXPECTED" >/usr/local/lib/vps-panel/node-package.sha256
install -m 600 /dev/null /var/lib/vps-panel/join.json
python3 - <<'PY'
import os,base64,pathlib,pwd
p=pathlib.Path('/var/lib/vps-panel/join.json');p.write_bytes(base64.b64decode(os.environ['JOIN_B64']))
u=pwd.getpwnam('vps-panel');os.chown(p,u.pw_uid,u.pw_gid)
PY
step=连接总控
bash /usr/local/lib/vps-panel/app/apps/control-next/install-node.sh
printf '\n  ✓ 安装完成 · 请返回总控配置线路\n\n'
