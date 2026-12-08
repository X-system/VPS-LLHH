import test from'node:test';import assert from'node:assert/strict';import{execFile}from'node:child_process';import{promisify}from'node:util';import{readFile}from'node:fs/promises';
test('BBRX按准确Debian构建动态定位历史签名仓库，不混装其他内核或架构',async()=>{
 const code=`import importlib.util
s=importlib.util.spec_from_file_location('headers','scripts/bbrx-headers.py');m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
def api(path):
 if path.endswith('/info'):return {'result':[{'archive_name':'debian-security','first_seen':'20251111T201739Z','name':'linux-headers-6.1.0-41-amd64_6.1.158-1_amd64.deb'}]}
 if path.endswith('/binfiles'):return {'result':[{'architecture':'amd64','hash':'a'*40}]}
 return {'result':[{'binary_version':'6.1.158-1','source':'linux'}]}
a=m.metadata('6.1.0-41-amd64','6.1.158-1','amd64',api);assert a[0]=='linux-headers-6.1.0-41-amd64';assert a[1]=='linux-headers-6.1.0-41-common';assert '20251111T201739Z' in a[2]
for kernel,version,arch in [('6.8.0-1-amd64','6.1.158-1','amd64'),('6.1.0-41-amd64','6.1.157-1','amd64'),('6.1.0-41-amd64','6.1.158-1','arm64')]:
 try:m.metadata(kernel,version,arch,api);raise AssertionError('must refuse mismatch')
 except ValueError:pass
print('metadata checked')`;
 const result=await promisify(execFile)(process.platform==='win32'?'python':'python3',['-B','-c',code],{windowsHide:true});assert.match(result.stdout,/metadata checked/);const script=await readFile('scripts/bbrx-headers.py','utf8');assert.match(script,/hashlib.sha256/);assert.match(script,/'--continue-at', '-'/);assert.match(script,/APT::Get::AllowUnauthenticated=false/);assert.match(script,/--no-remove/);
});
