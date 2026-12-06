#!/bin/bash
set -Eeuo pipefail
umask 077
[[ $(id -u) == 0 ]] || { echo '请使用 root 执行。';exit 1; }
step=验证环境
trap 'printf "\n[LLHH] 安装未完成：%s。请保留上方错误信息，修复后重试。\n" "$step" >&2' ERR
stage=$(mktemp -d /var/tmp/llhh-control.XXXXXXXX)
trap 'rm -rf -- "$stage"' EXIT
printf '\n  LLHH · 统一总控安装\n  › 验证环境\n'
[[ $(uname -s) == Linux && $(uname -m) == x86_64 ]] || { echo '目前支持 Debian 12 amd64。';exit 1; }
source /etc/os-release
[[ $ID == debian && ( $VERSION_ID == 12 || ( $VERSION_ID == 13 && ${VPS_INSTALL_TEST_DEBIAN13:-0} == 1 ) ) ]] || { echo '目前支持 Debian 12 amd64，未修改系统软件源。';exit 1; }
command -v systemctl >/dev/null && [[ -d /run/systemd/system ]] || { echo '系统未运行 systemd，无法安装后台服务。';exit 1; }
export DEBIAN_FRONTEND=noninteractive
apt-get -qq -o Acquire::Retries=3 -o Acquire::http::Timeout=20 -o Acquire::https::Timeout=20 -o DPkg::Lock::Timeout=600 update --error-on=any
apt-get -qq -y -o DPkg::Lock::Timeout=600 --no-remove install curl ca-certificates python3 tar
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
