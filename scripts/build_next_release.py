"""Build the independent next-controller package without publishing legacy versions."""
import subprocess,sys,pathlib,json,tarfile,gzip,io,hashlib
root=pathlib.Path(__file__).resolve().parents[1]
subprocess.run([sys.executable,str(root/'scripts/build_release.py')],cwd=root,check=True,stdout=subprocess.DEVNULL)
old=json.loads((root/'package.json').read_text(encoding='utf-8'))['version']
version=json.loads((root/'apps/control-next/package.json').read_text(encoding='utf-8'))['version']
target=root/'dist'/f'llhh-control-v{version}.tar.gz'
normalized={}
with tarfile.open(root/'dist'/f'vps-panel-v{old}.tar.gz','r:gz') as source,target.open('wb') as output,gzip.GzipFile(filename='',mode='wb',fileobj=output,mtime=0) as compressed,tarfile.open(fileobj=compressed,mode='w') as result:
 for member in source:
  data=source.extractfile(member).read()
  if member.name=='release-manifest.json':
   manifest=json.loads(data);manifest.update(nodeVersion=json.loads((root/'apps/control-next/node-package.json').read_text(encoding='utf-8'))['version'],version=version,component='control-next',entryPoint='apps/controller/src/server.mjs',generation='next',files=normalized);data=json.dumps(manifest,sort_keys=True).encode()
  else:
   if b'\0' not in data:data=data.replace(b'\r\n',b'\n')
   normalized[member.name]=hashlib.sha256(data).hexdigest()
  item=tarfile.TarInfo(member.name);item.size=len(data);item.mode=member.mode;result.addfile(item,io.BytesIO(data))
checksum=hashlib.sha256(target.read_bytes()).hexdigest()
target.with_suffix(target.suffix+'.sha256').write_text(checksum+'  '+target.name+'\n',encoding='ascii')
print(target);print(checksum)

# Headless nodes have their own version; the controller keeps its version.
node_version=json.loads((root/'apps/control-next/node-package.json').read_text(encoding='utf-8'))['version']
node_target=root/'dist'/f'llhh-node-v{node_version}.tar.gz'
with tarfile.open(target,'r:gz') as source,node_target.open('wb') as output,gzip.GzipFile(filename='',mode='wb',fileobj=output,mtime=0) as compressed,tarfile.open(fileobj=compressed,mode='w') as result:
 for member in source:
  data=source.extractfile(member).read()
  if member.name=='release-manifest.json':
   manifest=json.loads(data);manifest.update(version=node_version,component='headless-node',entryPoint='apps/control-next/src/node.mjs');data=json.dumps(manifest,sort_keys=True).encode()
  item=tarfile.TarInfo(member.name);item.size=len(data);item.mode=member.mode;result.addfile(item,io.BytesIO(data))
node_sha=hashlib.sha256(node_target.read_bytes()).hexdigest()
node_target.with_suffix(node_target.suffix+'.sha256').write_text(node_sha+'  '+node_target.name+'\n',encoding='ascii')
print(node_target);print(node_sha)
