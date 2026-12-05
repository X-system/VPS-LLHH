#!/bin/bash
set -Eeuo pipefail
umask 077
[[ $(id -u) == 0 ]] || { echo '请使用 root 执行。';exit 1; }
step=验证环境
trap 'printf "\n[LLHH] 安装未完成：%s。请保留上方错误信息，修复后重试。\n" "$step" >&2' ERR
stage=$(mktemp -d /var/tmp/llhh-control.XXXXXXXX)
trap 'rm -rf -- "$stage"' EXIT
printf '\n  LLHH · 统一总控安装\n  › 验证环境\n'
apt-get -qq -o DPkg::Lock::Timeout=180 update
apt-get -qq -y -o DPkg::Lock::Timeout=180 install curl ca-certificates python3 tar
version=0.1.0-test1
build=''
channel=''
url="https://github.com/X-system/VPS-LLHH/releases/download/${channel:-control-v$version}"
package="llhh-control-v$version${build:+-$build}.tar.gz"
step=下载并校验安装包
curl -fsSL --retry 3 "$url/$package" -o "$stage/package.tar.gz"
curl -fsSL --retry 3 "$url/$package.sha256" -o "$stage/checksum"
python3 - "$stage" <<'PY'
import sys,pathlib,tarfile,hashlib,re
p=pathlib.Path(sys.argv[1]);expected=(p/'checksum').read_text().split()[0]
assert re.fullmatch('[a-f0-9]{64}',expected) and hashlib.sha256((p/'package.tar.gz').read_bytes()).hexdigest()==expected,'安装包校验失败'
target=p/'app';target.mkdir()
with tarfile.open(p/'package.tar.gz') as archive:
 for m in archive.getmembers():
  name=pathlib.PurePosixPath(m.name)
  assert not name.is_absolute() and '..' not in name.parts and '\\' not in m.name and (m.isfile() or m.isdir()),'安装包路径不安全'
 archive.extractall(target)
PY
step=安装总控
bash "$stage/app/apps/control-next/install-control.sh" "$stage/app" "$stage/package.tar.gz"
