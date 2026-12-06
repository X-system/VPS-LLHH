#!/bin/bash
set -Eeuo pipefail
export LLHH_COMPONENT=node
umask 077
[[ $(id -u) == 0 ]] || { echo '请使用 root 执行。';exit 1; }
base=/usr/local/lib/vps-panel
package=${1:-$base/node-package.tar.gz}
checksum=${2:-$base/node-package.sha256}
[[ -f "$package" && -f "$checksum" ]] || { echo '本机安装包缺失，请从总控重新获取安装命令。';exit 1; }
printf '\n  › 校验本机安装包\n'
printf '%s  %s\n' "$(cat "$checksum")" "$package" | sha256sum -c -
stage=$(mktemp -d /var/tmp/llhh-repair.XXXXXXXX)
trap 'rm -rf -- "$stage"; if [[ ${prepared:-} == "$base"/app-next.* && -d ${prepared:-} ]];then rm -rf -- "$prepared";fi' EXIT
python3 - "$package" "$stage" <<'PY'
import sys,tarfile,pathlib,json,hashlib
with tarfile.open(sys.argv[1]) as archive:
 members=archive.getmembers();seen=set()
 for m in members:
  p=pathlib.PurePosixPath(m.name)
  if p.is_absolute() or '..' in p.parts or chr(92) in m.name or not(m.isfile() or m.isdir()) or m.name in seen:raise SystemExit('安装包路径不安全')
  seen.add(m.name)
 manifest=json.load(archive.extractfile('release-manifest.json'))
 if manifest.get('generation')!='next':raise SystemExit('不是当前总控节点安装包')
 for name,expected in manifest['files'].items():
  if hashlib.sha256(archive.extractfile(name).read()).hexdigest()!=expected:raise SystemExit('安装包内容校验失败')
 archive.extractall(sys.argv[2])
PY
# The private staging directory is created under umask 077. Only this public
# application tree is made readable before copying it to the service account.
chmod -R a+rX "$stage"
printf '  ✓ 安装包已验证\n  › 准备更新程序\n'
prepared=$(mktemp -d "$base/app-next.XXXXXXXX")
cp -a "$stage/." "$prepared/"
printf '  › 准备并验证运行依赖\n'
if [[ -d $base/app/node_modules ]] && cmp -s "$base/app/package-lock.json" "$prepared/package-lock.json";then
 cp -a "$base/app/node_modules" "$prepared/node_modules"
else
 "$base/runtime/bin/node" "$base/runtime/lib/node_modules/npm/bin/npm-cli.js" ci --omit=dev --ignore-scripts --no-audit --no-fund --prefix "$prepared"
fi
"$base/runtime/bin/node" --input-type=module - "$prepared" <<'JS'
import{pathToFileURL}from'node:url';
await import(pathToFileURL(process.argv[2]+'/apps/control-next/src/node.mjs'));
await import(pathToFileURL(process.argv[2]+'/apps/control-next/src/maintenance.mjs'));
JS
previous="$base/app-previous.${prepared##*.}"
was_running=0
systemctl is-active --quiet vps-panel-worker.service && was_running=1
switched=0
rollback(){
 code=$?
 trap - ERR
 echo '  ✗ 更新未完成，正在恢复后台程序。' >&2
 if [[ $switched == 1 && -d $previous ]];then
  mv "$base/app" "$prepared.failed"
  mv "$previous" "$base/app"
  if ! install -m 755 "$base/app/config/llhh" /usr/local/bin/llhh;then
   echo '  SSH菜单恢复未完成；后台恢复仍会继续，请在恢复后重新更新。' >&2
  fi
 fi
 systemctl daemon-reload || true
 systemctl start vps-panel-agent.service vps-panel-auth.service || true
 if [[ $was_running == 1 ]];then systemctl start vps-panel-worker.service || true;fi
 exit "$code"
}
trap rollback ERR
printf '  › 正在安装后台程序\n'
systemctl stop vps-panel-worker.service vps-panel-agent.service vps-panel-auth.service
mv "$base/app" "$previous"
if ! mv "$prepared" "$base/app";then mv "$previous" "$base/app";false;fi
switched=1
bash "$base/app/apps/control-next/install-node.sh"
if [[ $package != "$base/node-package.tar.gz" ]];then
 install -m 600 "$package" "$base/node-package.tar.gz"
 install -m 600 "$checksum" "$base/node-package.sha256"
fi
trap - ERR
# These paths were created directly under the fixed node application directory.
rm -rf -- "$previous"
printf '  ✓ 重新安装完成，数据与服务器身份已保留\n'
