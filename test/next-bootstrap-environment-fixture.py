"""Execute both current bootstrap preflights with fake package commands only."""
import json, os, pathlib, subprocess, tempfile

root = pathlib.Path(__file__).resolve().parents[1]
passed = []
with tempfile.TemporaryDirectory(prefix='next-bootstrap-') as temporary:
    base = pathlib.Path(temporary)
    for component in ('control', 'node'):
        source = (root / f'apps/control-next/bootstrap-{component}.sh').read_text()
        source = source.split('version=0.1.0-test1' if component == 'control' else 'stage=$(mktemp', 1)[0]
        for case in ('ready', 'unsupported', 'no-systemd', 'apt-failed', 'wrong-arch'):
            stage = base / (component + '-' + case)
            binary = stage / 'bin'
            binary.mkdir(parents=True)
            if case != 'no-systemd':
                (stage / 'systemd').mkdir()
            (stage / 'os-release').write_text('ID=' + ('ubuntu' if case == 'unsupported' else 'debian') + '\nVERSION_ID=12\n')
            commands = {
                'id': '#!/bin/bash\necho 0\n',
                'uname': '#!/bin/bash\nif [[ $1 == -s ]];then echo Linux;else echo ' + ('aarch64' if case == 'wrong-arch' else 'x86_64') + ';fi\n',
                'systemctl': '#!/bin/bash\nexit 0\n',
                'apt-get': '''#!/bin/bash
echo "$DEBIAN_FRONTEND $*" >>"$FIXTURE/calls"
[[ $CASE != apt-failed ]] || exit 100
'''
            }
            for name, code in commands.items():
                path = binary / name
                path.write_text(code)
                path.chmod(0o755)
            code = source.replace('/etc/os-release', str(stage / 'os-release')).replace('/run/systemd/system', str(stage / 'systemd')).replace('/var/tmp/llhh-control.', str(stage / 'download.')).replace('/usr/local/lib/vps-panel/runtime/bin/node', str(stage / 'absent-node'))
            result = subprocess.run(['bash', '-se'], input=code, text=True, capture_output=True, env={**os.environ, 'PATH': str(binary) + os.pathsep + os.environ['PATH'], 'FIXTURE': str(stage), 'CASE': case}, timeout=15)
            calls = (stage / 'calls').read_text().splitlines() if (stage / 'calls').exists() else []
            if case == 'ready':
                assert result.returncode == 0, (component, case, result.stderr)
                assert len(calls) == 2 and all('noninteractive' in x and 'DPkg::Lock::Timeout=600' in x for x in calls)
                assert '--no-remove install' in calls[1] and '--error-on=any' in calls[0]
            else:
                assert result.returncode != 0, (component, case)
                assert len(calls) == (1 if case == 'apt-failed' else 0), (component, case, calls)
            passed.append(component + ':' + case)
print(json.dumps({'passed': passed}))
