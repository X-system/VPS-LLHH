"""Run the documented copy/paste command without network or package mutations."""
import json, os, pathlib, subprocess, tempfile
root = pathlib.Path(__file__).resolve().parents[1]
command = (root / 'README.md').read_text().split('```bash\n', 1)[1].split('\n```', 1)[0]
assert 'https://x-system.github.io/VPS-LLHH/' in command
with tempfile.TemporaryDirectory(prefix='short-install-') as temporary:
    directory = pathlib.Path(temporary)
    for name, script in {
        'apt-get': '''#!/bin/bash
printf '%s\\n' "$*" >>"$FIXTURE/apt"
[[ $CASE != dependency-failure ]] || exit 100
''',
        'curl': '''#!/bin/bash
printf 'printf ENTRY_EXECUTED'
[[ $CASE != partial-download ]] || exit 22
'''
    }.items():
        path = directory / name
        path.write_text(script)
        path.chmod(0o755)
    for case in ('success', 'partial-download', 'dependency-failure'):
        log = directory / 'apt'
        log.unlink(missing_ok=True)
        result = subprocess.run(['bash', '-c', command], text=True, capture_output=True, env={**os.environ, 'PATH': str(directory) + os.pathsep + os.environ['PATH'], 'CASE': case, 'FIXTURE': temporary}, timeout=15)
        if case == 'success':
            assert result.returncode == 0 and result.stdout == 'ENTRY_EXECUTED', result
            calls = log.read_text().splitlines()
            assert len(calls) == 2 and all('DPkg::Lock::Timeout=600' in line for line in calls)
            assert '--no-remove install curl ca-certificates' in calls[1]
        else:
            assert result.returncode != 0 and 'ENTRY_EXECUTED' not in result.stdout, result
print(json.dumps({'completeDownloadBeforeExecution': True, 'automaticDependencies': True}))
