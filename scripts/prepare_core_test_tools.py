"""Prepare checksum-pinned official cores for local-only integration fixtures."""
import hashlib
import io
import json
import pathlib
import sys
import urllib.request
import zipfile

destination = pathlib.Path(sys.argv[1]).resolve()
destination.mkdir(parents=True, exist_ok=True)
releases = json.loads((pathlib.Path(__file__).resolve().parents[1] / 'config/releases.json').read_text())
for component, filename in [('xray', 'xray'), ('hysteria', 'hysteria'), ('mtproto', 'mtprotoproxy.py')]:
    release = releases[component]
    with urllib.request.urlopen(release['url'], timeout=60) as response:
        archive = response.read(100 * 1024 * 1024)
    if hashlib.sha256(archive).hexdigest() != release['sha256']:
        raise RuntimeError(component + ' checksum mismatch')
    payload = zipfile.ZipFile(io.BytesIO(archive)).read('xray') if component == 'xray' else archive
    target = destination / filename
    target.write_bytes(payload)
    target.chmod(0o755)
    print(component + ' ' + release['version'] + ' verified')
