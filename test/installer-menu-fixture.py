"""Exercise interactive menus in a real PTY, without installing software."""
import pathlib,sys,os,pty,select,time,tempfile,json,sqlite3
root=pathlib.Path(sys.argv[1]if len(sys.argv)>1 else pathlib.Path(__file__).resolve().parents[1])
source=(root/'bootstrap.sh').read_text()
with tempfile.TemporaryDirectory(prefix='llhh-menu-')as temporary:
    path=pathlib.Path(temporary);(path/'versions.json').write_text('[{"tag":"v0.3.3-test1"}]')
    code='set -Eeuo pipefail\nINSTALLABLE_VERSIONS=\'["v0.3.3-test1"]\'\nCONTROLLER_INSTALLABLE_VERSIONS=\'[]\'\nINSTALL_ROLE=""\nVERSION=""\nEXISTING_ACTION=""\nRESTORE=0\nllhh_stop(){ echo "$1";exit 1; }\nllhh_step(){ :; }\n'
    code+=source[source.index('INTERACTIVE=0'):source.index('STAGE=$(mktemp')]
    code+='STAGE='+str(path)+'\nprintf "  1) 0.3.3-test1（测试版）\\n"\n'
    code+=source[source.index('if [[ -z $VERSION ]];then'):source.index('EXPECTED=$(python3')]
    code+=source[source.index("heading '第3步"):source.index('ASSET="vps-panel-')]
    code+='echo FIXTURE_CONFIRMED\n'
    code=code.replace('PANEL_BASE=/usr/local/lib/vps-panel','PANEL_BASE='+str(path/'absent')).replace('PANEL_BASE=/usr/local/lib/llhh-controller','PANEL_BASE='+str(path/'controller-absent'))
    code=code.replace('PANEL_ETC=/etc/vps-panel','PANEL_ETC='+str(path/'node-config')).replace('PANEL_DATA=/var/lib/vps-panel','PANEL_DATA='+str(path/'node-data')).replace('PANEL_ETC=/etc/llhh-controller','PANEL_ETC='+str(path/'controller-config')).replace('PANEL_DATA=/var/lib/llhh-controller','PANEL_DATA='+str(path/'controller-data'))
    script=path/'menu.sh';script.write_text(code)
    for payload,success,cancelled,controller in [(b'9\n2\n9\n1\n1\n',True,False,False),(b'1\n1\n0\n',False,True,False),(b'\x04',False,False,False),(b'9\n3\n1\n1\n',True,False,True)]:
        script.write_text(code.replace("CONTROLLER_INSTALLABLE_VERSIONS='[]'","CONTROLLER_INSTALLABLE_VERSIONS='[\"v0.1.0-test1\"]'")if controller else code)
        pid,fd=pty.fork()
        if pid==0:os.execv('/bin/bash',['bash',str(script)])
        os.write(fd,payload);chunks=[];deadline=time.monotonic()+10
        while time.monotonic()<deadline:
            ready,_,_=select.select([fd],[],[],.2)
            if ready:
                try:data=os.read(fd,65536)
                except OSError:break
                if not data:break
                chunks.append(data)
        else:os.kill(pid,9);raise AssertionError('menu stalled')
        os.close(fd);_,status=os.waitpid(pid,0);text=b''.join(chunks).decode('utf-8','replace')
        assert ('请输入 [1-3]'if controller else'请输入 [1-2]')in text,text
        if controller:assert '已选择：总控端'in text,text
        if success:
            assert '输入无效'in text and '请输入版本序号'in text and '请输入 [1/0]'in text and 'FIXTURE_CONFIRMED'in text and status==0,text
        elif cancelled:assert '已取消'in text and 'FIXTURE_CONFIRMED'not in text and status==0,text
        else:assert '输入已中断'in text and status!=0,text
    # The same real PTY exercises all installed-panel choices without using any
    # actual system panel files, account commands, network or uninstall code.
    app=path/'existing';(app/'app').mkdir(parents=True);state=path/'system.json';state.write_text('{"role":"exit"}')
    existing=code.replace(str(path/'absent'),str(app)).replace(str(path/'node-config'),str(path))
    existing=existing.replace('set -Eeuo pipefail','set -Eeuo pipefail\nllhh(){ echo FIXTURE_ADDRESS; }')
    script.write_text(existing)
    for payload,expected in [(b'2\n1\n','已跳过安装'),(b'2\n2\n1\n1\n','FIXTURE_CONFIRMED'),(b'1\n3\n1\nDELETE\n1\n','FIXTURE_CONFIRMED'),(b'1\n3\n1\nNO\n','已取消')]:
        pid,fd=pty.fork()
        if pid==0:os.execv('/bin/bash',['bash',str(script)])
        os.write(fd,payload);chunks=[];deadline=time.monotonic()+10
        while time.monotonic()<deadline:
            ready,_,_=select.select([fd],[],[],.2)
            if ready:
                try:data=os.read(fd,65536)
                except OSError:break
                if not data:break
                chunks.append(data)
        else:os.kill(pid,9);raise AssertionError('existing menu stalled')
        os.close(fd);_,status=os.waitpid(pid,0);text=b''.join(chunks).decode('utf-8','replace')
        assert expected in text and status==0,text
        if payload==b'2\n1\n':assert 'FIXTURE_CONFIRMED'not in text,text
    # A keep-data uninstall leaves no application. Restore the persisted role
    # from the database, and never treat these accounts as a fresh installation.
    (path/'node-data').mkdir();database=path/'node-data/panel.sqlite'
    db=sqlite3.connect(database);db.execute('CREATE TABLE config(key TEXT,value TEXT)');db.execute('INSERT INTO config VALUES (?,?)',('settings','{"role":"exit"}'));db.commit();db.close()
    script.write_text(code)
    for payload,expected in [(b'1\n1\n1\n1\n','FIXTURE_CONFIRMED'),(b'1\n0\n','已取消'),(b'1\n2\n1\nDELETE\n1\n','FIXTURE_CONFIRMED')]:
        pid,fd=pty.fork()
        if pid==0:os.execv('/bin/bash',['bash',str(script)])
        os.write(fd,payload);chunks=[];deadline=time.monotonic()+10
        while time.monotonic()<deadline:
            ready,_,_=select.select([fd],[],[],.2)
            if ready:
                try:data=os.read(fd,65536)
                except OSError:break
                if not data:break
                chunks.append(data)
        else:os.kill(pid,9);raise AssertionError('retained-data menu stalled')
        os.close(fd);_,status=os.waitpid(pid,0);text=b''.join(chunks).decode('utf-8','replace')
        assert '检测到此面板的保留数据'in text and expected in text and status==0,text
        if payload==b'1\n1\n1\n1\n':assert '已选择：出口端'in text and '恢复安装：保留此面板账户'in text,text
print(json.dumps({'roleAndVersionPrompts':True,'invalidInputRetried':True,'confirmationAndCancellation':True,'eofHandled':True}))
