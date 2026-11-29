"""Exercise the release transaction without contacting GitHub."""
import pathlib,sys,tempfile,json,os,hashlib,urllib.error,io
from unittest.mock import patch
sys.dont_write_bytecode=True
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'scripts'))
import publish_release as publisher

mode=sys.argv[1];component=sys.argv[2]if len(sys.argv)>2 else'node';requests=[];published=False
class Response(io.BytesIO):
    status=200
    def __init__(self,value):super().__init__(json.dumps(value).encode())
class Opener:
    def open(self,request,timeout):
        global published
        requests.append(request);method=request.get_method();url=request.full_url
        if '/releases/tags/'in url:
            if mode=='existing':return Response({'draft':False})
            raise urllib.error.HTTPError(url,404,'missing',{},None)
        if url.endswith('/releases'):
            body=json.loads(request.data);assert body['draft']is True;
            if component=='controller':assert body['tag_name'].startswith('controller-v')and body['name'].startswith('【总控端】')
            else:assert body['tag_name'].startswith(('relay-v','exit-v'))
            assert '修复' in body['body'];assert ('llhh:update-policy' in body['body'])==(mode=='required')
            return Response({'id':7,'draft':True,'tag_name':'untagged-fixture','target_commitish':'a'*40,'assets':[]})
        if url.startswith('https://uploads.github.com/'):
            if mode=='failure':raise urllib.error.HTTPError(url,403,'denied',{},None)
            return Response({'size':len(request.data),'digest':'sha256:'+hashlib.sha256(request.data).hexdigest()})
        assert method=='PATCH';assert len([r for r in requests if r.full_url.startswith('https://uploads.github.com/')])in (4,8)
        body=json.loads(request.data);assert body['draft']is False
        assert body['tag_name'].startswith('controller-v'if component=='controller'else('relay-v','exit-v'))
        published=True;return Response(body)

with tempfile.TemporaryDirectory()as temporary:
    root=pathlib.Path(temporary);(root/'dist').mkdir();(root/'package.json').write_text('{"version":"0.2.0"}');(root/'bootstrap.sh').write_text("#!/bin/bash\nREPOSITORY=''\nVERSION=''\n")
    prefix='llhh-controller-'if component=='controller'else'vps-panel-'
    (root/'dist'/(prefix+'v0.2.0.tar.gz')).write_bytes(b'fixture-package');(root/'dist'/(prefix+'v0.2.0.tar.gz.sha256')).write_text('fixture-checksum')
    if component=='controller':
        (root/'apps/controller').mkdir(parents=True);(root/'apps/controller/package.json').write_text('{"version":"0.2.0"}')
    notes=root/('apps/controller/releases'if component=='controller'else'docs/releases');notes.mkdir(parents=True)
    if mode!='missing':(notes/'0.2.0.md').write_text('# 0.2.0\n'+('新增线路管理，修复移动端布局与更新提醒。'*10),encoding='utf-8')
    if mode=='required':
        (root/'config').mkdir();(root/'config/update-policy.json').write_text('{"required":true}')
    with patch.object(publisher,'ROOT',root),patch.dict(os.environ,{'GITHUB_REPOSITORY':'fixture/VPS-LLHH','GITHUB_SHA':'a'*40,'GH_RELEASE_TOKEN':'fixture-token','LLHH_RELEASE_COMPONENT':component}),patch.object(publisher.urllib.request,'build_opener',return_value=Opener()):
        if mode=='missing':
            try:publisher.main()
            except RuntimeError as error:assert '更新说明' in str(error)
            else:raise AssertionError('Missing notes allowed')
            assert requests==[]
        elif mode=='failure':
            try:publisher.main()
            except RuntimeError as error:assert 'fixture-token'not in str(error)
            else:raise AssertionError('Failed upload was published')
            assert not published
        else:
            publisher.main();assert published==(mode!='existing')
    if mode=='existing':assert len(requests)==(1 if component=='controller'else 2)
    for invalid in ['owner/repo;reboot','owner/repo\nsecret','../repo']:
        try:publisher.installer(invalid,'v0.2.0',"REPOSITORY=''\nVERSION=''\n")
        except ValueError:pass
        else:raise AssertionError('Unsafe repository accepted')
print(json.dumps({'mode':mode,'passed':True}))
