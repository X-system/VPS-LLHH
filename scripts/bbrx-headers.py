#!/usr/bin/env python3
"""Fetch exact running Debian headers through signed APT, never replace a kernel."""
import json
import hashlib
import os
import pathlib
import re
import subprocess
import shlex
import tempfile
import urllib.parse
import urllib.request

def run(args, capture=False):
    return subprocess.run(args, check=True, text=True, stdout=subprocess.PIPE if capture else None,
        env={**os.environ, 'DEBIAN_FRONTEND': 'noninteractive'}, timeout=300).stdout

def api(path):
    request = urllib.request.Request('https://snapshot.debian.org/mr/' + path, headers={'User-Agent': 'LLHH-header-resolver'})
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)

def metadata(kernel, version, arch, fetch=api):
    if not re.fullmatch(r'6\.1\.0-\d+-(?:amd64|arm64|cloud-amd64|cloud-arm64)', kernel):
        raise ValueError('当前内核不是支持的Debian 6.1构建，请使用BBR')
    name = 'linux-headers-' + kernel
    versions = fetch('binary/' + name + '/')['result']
    if not any(row.get('binary_version') == version and row.get('source') == 'linux' for row in versions):
        raise ValueError('找不到与运行内核完全一致的官方headers版本')
    files = fetch('binary/' + name + '/' + urllib.parse.quote(version, safe='') + '/binfiles')['result']
    file = next((row for row in files if row.get('architecture') == arch and re.fullmatch('[a-f0-9]{40}', row.get('hash', ''))), None)
    if not file:
        raise ValueError('找不到匹配CPU架构的编译头文件')
    info = fetch('file/' + file['hash'] + '/info')['result']
    row = next((row for row in info if row.get('archive_name') in ('debian', 'debian-security') and re.fullmatch(r'\d{8}T\d{6}Z', row.get('first_seen', '')) and row.get('name', '').startswith(name + '_')), None)
    if not row:
        raise ValueError('历史仓库元数据不完整，已停止')
    archive = row['archive_name']
    distribution = 'bookworm-security' if archive == 'debian-security' else 'bookworm'
    source = 'deb [check-valid-until=no] https://snapshot.debian.org/archive/' + archive + '/' + row['first_seen'] + '/ ' + distribution + ' main\n'
    common = 'linux-headers-' + re.match(r'6\.1\.0-\d+', kernel).group(0) + '-common'
    return name, common, source

def main():
    kernel = os.uname().release
    if pathlib.Path('/lib/modules/' + kernel + '/build/Makefile').is_file():
        return
    image = run(['dpkg-query', '-W', '-f=${Version}', 'linux-image-' + kernel], True).strip()
    running = os.uname().version
    if not re.fullmatch(r'6\.1\.[0-9]+-[0-9]+(?:\+deb12u[0-9]+)?', image) or 'Debian ' + image not in running:
        raise ValueError('运行内核与安装包版本不一致，不能混装headers；已保留原算法')
    arch = run(['dpkg', '--print-architecture'], True).strip()
    name, common, source = metadata(kernel, image, arch)
    print('[BBRx] 已定位运行内核的准确版本：' + image, flush=True)
    with tempfile.TemporaryDirectory(prefix='llhh-headers-') as temporary:
        base = pathlib.Path(temporary)
        (base / 'source.list').write_text(source, encoding='ascii')
        for name_part in ['lists/partial', 'archives/partial']:
            (base / name_part).mkdir(parents=True)
        options = ['-o', 'DPkg::Lock::Timeout=180', '-o', 'Acquire::Retries=2', '-o', 'Acquire::https::Timeout=30',
            '-o', 'Dir::Etc::sourcelist=' + str(base / 'source.list'), '-o', 'Dir::Etc::sourceparts=-',
            '-o', 'Dir::State::lists=' + str(base / 'lists'), '-o', 'Dir::Cache::archives=' + str(base / 'archives'),
            '-o', 'Acquire::Check-Valid-Until=false', '-o', 'APT::Get::AllowUnauthenticated=false']
        run(['apt-get', *options, 'update'])
        packages = [name + '=' + image, common + '=' + image]
        plan = run(['apt-get', *options, '-s', '--no-remove', '--no-install-recommends', '--no-upgrade', 'install', *packages], True)
        if re.search(r'^(?:Remv |Inst (?:linux-image|linux-base|grub|systemd|initramfs))', plan, re.M) or not re.search(r'^Inst ' + re.escape(name) + r' .*\(' + re.escape(image) + r'\s', plan, re.M):
            raise ValueError('安装计划会变更内核或系统引导，已拒绝')
        # APT has verified the repository signature. Use its SHA256 metadata,
        # then resume interrupted large files instead of restarting every fetch.
        uris = run(['apt-get', *options, '--print-uris', '--download-only', '-y', '--no-remove', '--no-install-recommends', '--no-upgrade', 'install', *packages], True)
        for line in uris.splitlines():
            if not line.startswith("'https://"):
                continue
            fields = shlex.split(line)
            if len(fields) < 3:
                raise ValueError('软件包下载信息不完整')
            url, filename, size = fields[:3]
            parsed = urllib.parse.urlsplit(url)
            if parsed.hostname != 'snapshot.debian.org' or pathlib.Path(filename).name != filename or not filename.endswith('.deb') or not size.isdigit() or not 0 < int(size) < 150000000:
                raise ValueError('软件包下载地址不正确')
            package_name = filename.split('_')[0]
            records = run(['apt-cache', *options, 'show', package_name], True)
            hashes = [re.search(r'^SHA256: ([a-f0-9]{64})$', record, re.M).group(1) for record in records.split('\n\n') if re.search(r'^SHA256: [a-f0-9]{64}$', record, re.M) and re.search(r'^Filename: .*' + re.escape(filename) + r'$', record, re.M)]
            if not hashes:
                raise ValueError('签名软件索引中没有对应包的SHA256')
            target = base / 'archives' / filename
            partial = base / 'archives' / 'partial' / filename
            for attempt in range(4):
                fetched = subprocess.run(['curl', '--proto', '=https', '--proto-redir', '=https', '--tlsv1.2', '--http1.1', '-fL', '--connect-timeout', '20', '--max-time', '120', '--continue-at', '-', '--output', str(partial), url], timeout=140)
                if fetched.returncode == 0 and partial.is_file() and partial.stat().st_size == int(size) and hashlib.sha256(partial.read_bytes()).hexdigest() in hashes:
                    partial.rename(target)
                    break
                if partial.is_file() and partial.stat().st_size >= int(size):
                    partial.unlink()
                print('[BBRx] 下载连接中断，保留已下载部分并继续：' + filename, flush=True)
            else:
                raise ValueError('匹配头文件下载中断，已保留原算法，请稍后重试')
        print('[BBRx] 从Debian签名历史仓库补齐匹配headers，不更换内核、不重启', flush=True)
        run(['apt-get', *options, '-y', '--no-remove', '--no-install-recommends', '--no-upgrade', 'install', *packages])
    if not pathlib.Path('/lib/modules/' + kernel + '/build/Makefile').is_file():
        raise ValueError('安装后仍缺少编译头文件，已保留原算法')

if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print('[BBRx] 匹配编译头文件失败：' + str(error), file=__import__('sys').stderr)
        raise SystemExit(1)
