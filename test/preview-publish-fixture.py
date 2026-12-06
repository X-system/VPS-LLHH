"""Run the actual preview publication shell with local packages and a fake gh."""
import json, os, pathlib, subprocess, tempfile, textwrap, sys
root=pathlib.Path(__file__).resolve().parents[1]
workflow=(root/'.github/workflows/control-next.yml').read_text()
block=workflow.split('      - name: Publish independent preview',1)[1].split('        run: |\n',1)[1].split('\n  publish-short-entry:',1)[0]
script=textwrap.dedent(block)
results=[]
for fail in (False,True):
 with tempfile.TemporaryDirectory(prefix='preview-publish-') as directory:
  stage=pathlib.Path(directory);(stage/'bin').mkdir();(stage/'dist').mkdir();app=stage/'apps/control-next';(app/'releases').mkdir(parents=True)
  for component,version in [('control','0.1.0-test1'),('node','0.1.0-test2')]:
   name=f'llhh-{component}-v{version}.tar.gz';(stage/'dist'/name).write_bytes(b'fixture-only-package');(stage/'dist'/(name+'.sha256')).write_text('fixture checksum')
  (app/'package.json').write_text('{"version":"0.1.0-test1"}');(app/'node-package.json').write_text('{"version":"0.1.0-test2"}')
  (app/'bootstrap-control.sh').write_text((root/'apps/control-next/bootstrap-control.sh').read_text())
  for name in ['0.1.0-test1.md','node-0.1.0-test2.md']:(app/'releases'/name).write_text('fixture notes')
  gh=stage/'bin/gh';gh.write_text('#!'+sys.executable+'\n'+textwrap.dedent('''\
import json,os,sys
args=sys.argv[1:]
with open(os.environ['FIXTURE_EVENTS'],'a') as out:out.write(json.dumps(args)+'\\n')
if args[:2]==['release','upload'] and os.environ['FIXTURE_FAIL']=='1' and any('llhh-node-' in x for x in args):sys.exit(23)
'''));gh.chmod(0o755)
  events=stage/'events.jsonl';env={**os.environ,'PATH':str(stage/'bin')+os.pathsep+os.environ['PATH'],'FIXTURE_EVENTS':str(events),'FIXTURE_FAIL':str(int(fail)),'GITHUB_SHA':'a'*40}
  result=subprocess.run(['bash','-se'],input=script,text=True,capture_output=True,cwd=stage,env=env)
  calls=[json.loads(line) for line in events.read_text().splitlines()];uploads=[a for a in calls if a[:2]==['release','upload']];installers=[a for a in uploads if 'dist/bootstrap-control.sh' in a]
  if fail:assert result.returncode!=0 and not installers,(result.returncode,result.stderr,calls)
  else:assert result.returncode==0 and len(installers)==1 and uploads[-1]==installers[0],(result.returncode,result.stderr,calls)
  results.append(not fail)
print(json.dumps({'successInstallerLast':results[0],'failedNodeUploadKeepsPreviousInstaller':not results[1]}))
