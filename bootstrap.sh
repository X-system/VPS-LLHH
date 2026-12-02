#!/bin/bash
set -Eeuo pipefail
umask 077
REPOSITORY=''
VERSION=''
INSTALLABLE_VERSIONS='["v0.3.3-test2"]'
# Populate only after the independent controller release has passed acceptance.
CONTROLLER_INSTALLABLE_VERSIONS='["v0.1.0-test1"]'
RESTORE=0
INSTALL_ROLE=''
EXISTING_ACTION=''
while [[ $# -gt 0 ]]; do
 case "$1" in --repository) REPOSITORY=${2:?缺少仓库};shift 2;;--version) VERSION=${2:?缺少版本};shift 2;;--role)INSTALL_ROLE=${2:?缺少安装角色};shift 2;;--restore)RESTORE=1;shift;;*) echo '参数错误。';exit 1;;esac
done
[[ $REPOSITORY =~ ^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}/[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$ ]] || { echo '请指定GitHub仓库：--repository owner/repo';exit 1; }
[[ -z $VERSION || $VERSION =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-test[1-9][0-9]*)?$ ]] || { echo '版本格式错误，例如 v0.2.0-test1';exit 1; }
[[ -z $INSTALL_ROLE || $INSTALL_ROLE == relay || $INSTALL_ROLE == exit || $INSTALL_ROLE == controller ]] || { echo '安装角色错误。';exit 1; }
[[ $(id -u) == 0 ]] || { echo '请使用root或sudo。';exit 1; }
# LLHH_EMBED_ENVIRONMENT
if ! declare -F llhh_environment >/dev/null;then
 source "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/config/install-environment.sh"
fi
llhh_environment ca-certificates curl python3
INTERACTIVE=0
heading(){ printf "\n----------------------------------------\n  %s\n----------------------------------------\n" "$1"; }
ask(){
 [[ -r /dev/tty ]] || llhh_stop '没有可交互终端；无人值守请指定--role和--version。'
 printf '%s' "$2" >/dev/tty
 if ! IFS= read -r "$1" </dev/tty;then llhh_stop '输入已中断。没有继续安装，可重新执行原命令。';fi
}
heading 'LLHH 安装向导'
printf '  环境检查已通过，接下来选择角色和版本。\n'
if [[ -z $INSTALL_ROLE ]];then
 INTERACTIVE=1
 heading '第1步 / 3  选择服务器角色'
 printf '  1) 中转端  接入用户，直出或连接ATT出口\n  2) 出口端  接收中转机流量并提供出口\n'
 ROLE_PROMPT='请输入 [1-2]：'
 if [[ $CONTROLLER_INSTALLABLE_VERSIONS == '[]' ]];then printf '\n  总控端暂未开放安装。\n\n';else printf '  3) 总控端  统一管理用户、线路与订阅\n\n';ROLE_PROMPT='请输入 [1-3]：';fi
 while true;do
  ask ROLE_CHOICE "$ROLE_PROMPT"
  case "$ROLE_CHOICE" in 1)INSTALL_ROLE=relay;break;;2)INSTALL_ROLE=exit;break;;3)if [[ $CONTROLLER_INSTALLABLE_VERSIONS != '[]' ]];then INSTALL_ROLE=controller;break;fi;printf '总控端暂未开放安装。\n';;*)printf '输入无效，请选择上方列出的数字。\n';;esac
 done
fi
ROLE_LABEL='中转端';ROLE_VERSIONS=$INSTALLABLE_VERSIONS
[[ $INSTALL_ROLE != exit ]] || ROLE_LABEL='出口端'
if [[ $INSTALL_ROLE == controller ]];then ROLE_LABEL='总控端';ROLE_VERSIONS=$CONTROLLER_INSTALLABLE_VERSIONS;[[ $ROLE_VERSIONS != '[]' ]] || llhh_stop '总控端尚未发布可安装版本，当前面板未更改。';fi
PANEL_BASE=/usr/local/lib/vps-panel
PANEL_ETC=/etc/vps-panel
PANEL_DATA=/var/lib/vps-panel
OTHER_BASE=/usr/local/lib/llhh-controller
[[ $INSTALL_ROLE != controller ]] || OTHER_BASE=/usr/local/lib/vps-panel
OTHER_INSTALLED=0
[[ ! -f $OTHER_BASE/app/package.json ]] || OTHER_INSTALLED=1
export LLHH_COMPONENT=node
if [[ $INSTALL_ROLE == controller ]];then PANEL_BASE=/usr/local/lib/llhh-controller;PANEL_ETC=/etc/llhh-controller;PANEL_DATA=/var/lib/llhh-controller;export LLHH_COMPONENT=controller;fi
saved_role(){
 python3 - "$PANEL_ETC/system.json" "$PANEL_DATA/panel.sqlite" "$LLHH_COMPONENT" <<'SAVED_ROLE'
import json,pathlib,sqlite3,sys
path=pathlib.Path(sys.argv[1])
if path.is_file():role=json.loads(path.read_text())['role']
else:
 c=sqlite3.connect(pathlib.Path(sys.argv[2]).as_uri()+'?mode=ro',uri=True)
 try:role=json.loads(c.execute("SELECT value FROM config WHERE key='settings'").fetchone()[0])['role']
 finally:c.close()
assert role in('relay','exit','controller')and(role=='controller')==(sys.argv[3]=='controller'),'保留数据属于另一类面板，未执行覆盖'
print(role)
SAVED_ROLE
}
if [[ -e $PANEL_BASE/app ]];then
 heading '检测到已安装的 LLHH 面板'
 printf '  1) 跳过：保留当前面板，不做修改\n  2) 覆盖安装（保留数据）：替换程序，保留账户、配置和统计\n  3) 全新安装：清除面板数据，重新开始网页激活\n\n'
 while true;do
  ask EXISTING_CHOICE '请输入 [1-3]：'
  case "$EXISTING_CHOICE" in
   1) printf '\n已跳过安装，现有面板未更改。\n如需查看入口，请输入 llhh。\n';exit 0;;
   2) EXISTING_ACTION=overwrite;RESTORE=1;INSTALL_ROLE=$(saved_role);break;;
   3) EXISTING_ACTION=fresh;RESTORE=0;break;;
   *) printf '输入无效，请输入数字1、2或3。\n';;
  esac
 done
 INTERACTIVE=1
elif [[ -f $PANEL_DATA/panel.sqlite || -f $PANEL_ETC/system.json ]];then
 heading '检测到此面板的保留数据'
 if [[ $RESTORE == 1 ]];then EXISTING_ACTION=restore;INSTALL_ROLE=$(saved_role)
 else
  printf '  1) 恢复安装：保留账户、用户和统计\n  2) 全新安装：清除当前面板数据\n  0) 取消\n'
  while true;do
   ask DATA_CHOICE '请选择 [0-2]：'
   case "$DATA_CHOICE" in 1)RESTORE=1;EXISTING_ACTION=restore;INSTALL_ROLE=$(saved_role);break;;2)RESTORE=0;EXISTING_ACTION=fresh;break;;0)printf '已取消，保留数据未改动。\n';exit 0;;*)printf '请输入上方的数字。\n';;esac
  done
  INTERACTIVE=1
 fi
fi
case "$INSTALL_ROLE" in relay)ROLE_LABEL='中转端';;exit)ROLE_LABEL='出口端';;controller)ROLE_LABEL='总控端';;esac
printf '\n已选择：%s\n' "$ROLE_LABEL"
heading '第2步 / 3  选择安装版本'
STAGE=$(mktemp -d /var/tmp/llhh-bootstrap.XXXXXXXX)
cleanup(){ if [[ $STAGE == /var/tmp/llhh-bootstrap.* && -d $STAGE && ! -L $STAGE ]];then rm -rf -- "$STAGE";fi; }
trap cleanup EXIT
llhh_step '获取可安装版本列表'
python3 - "$REPOSITORY" "$STAGE/versions.json" "$INSTALL_ROLE" "$ROLE_VERSIONS" <<'CATALOG'
import sys,json,re,urllib.request
repo=sys.argv[1];role=sys.argv[3];found={};allowed=json.loads(sys.argv[4])if len(sys.argv)>4 else None
pattern=r'v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-test([1-9]\d*))?'
for page in range(1,11):
 req=urllib.request.Request('https://api.github.com/repos/'+repo+'/releases?per_page=100&page='+str(page),headers={'User-Agent':'VPS-LLHH-installer','Accept':'application/vnd.github+json'})
 with urllib.request.urlopen(req,timeout=30)as response:releases=json.load(response)
 if not isinstance(releases,list):raise RuntimeError('发布列表格式错误')
 for release in releases:
  tag=release.get('tag_name','');prefix=role+'-';version_tag=tag[len(prefix):]if tag.startswith(prefix)else '';match=re.fullmatch(pattern,version_tag)
  if allowed is not None and version_tag not in allowed:continue
  if not match or release.get('draft')or '<!-- llhh:installer -->'in(release.get('body')or ''):continue
  test=match[4]is not None
  if bool(release.get('prerelease'))!=test:continue
  name=('llhh-controller-'if role=='controller'else'vps-panel-')+version_tag+'.tar.gz';url='https://github.com/'+repo+'/releases/download/'+tag+'/'+name
  asset=next((a for a in release.get('assets',[])if a.get('name')==name),None)
  if not asset or asset.get('browser_download_url')!=url or not re.fullmatch(r'sha256:[a-f0-9]{64}',asset.get('digest',''))or not 0<asset.get('size',0)<=20*1024*1024:continue
  found[tag]={'tag':version_tag,'releaseTag':tag,'label':version_tag[1:]+('（测试版）'if test else ''),'sha256':asset['digest'][7:],'sort':tuple(map(int,match.group(1,2,3)))+(int(match[4])if test else 0,test is False)}
 if len(releases)<100:break
if not found:raise RuntimeError('暂时没有可安装的发布版本，请稍后重试')
# A stable release follows every test build of the same base version.
items=sorted(found.values(),key=lambda a:(*a['sort'][:3],a['sort'][4],a['sort'][3]))
with open(sys.argv[2],'w')as output:json.dump(items,output)
for i,item in enumerate(items,1):print('  '+str(i)+') '+item['label'])
CATALOG
if [[ -z $VERSION ]];then
 INTERACTIVE=1
 printf '\n请从上方列表选择版本，带（测试版）的为测试版本。\n'
 [[ -r /dev/tty ]] || { echo '无人值守安装请通过 --version v0.2.0-test1 指定版本。';exit 1; }
 while true;do
  ask CHOICE '请输入版本序号：'
  if [[ $CHOICE =~ ^[1-9][0-9]{0,3}$ ]];then
   VERSION=$(python3 -c 'import json,sys;items=json.load(open(sys.argv[1]));n=int(sys.argv[2]);print(items[n-1]["tag"]if 0<n<=len(items)else "")' "$STAGE/versions.json" "$CHOICE")
   [[ -z $VERSION ]] || break
  fi
  echo '序号无效，请重新输入：'
 done
fi
llhh_step '验证所选安装版本'
EXPECTED=$(python3 -c 'import json,sys;items=json.load(open(sys.argv[1]));item=next((a for a in items if a["tag"]==sys.argv[2]),None);print(item["sha256"]if item else "")' "$STAGE/versions.json" "$VERSION")
[[ $EXPECTED =~ ^[a-f0-9]{64}$ ]] || llhh_stop '所选版本当前不提供安装，或发布校验信息不完整，请重新运行选择可安装版本。'
python3 - "$VERSION" "$EXISTING_ACTION" <<'EXISTING'
import sys,json,pathlib,os
base=pathlib.Path('/usr/local/lib/llhh-controller'if os.environ.get('LLHH_COMPONENT')=='controller'else'/usr/local/lib/vps-panel')
path=base/('app/apps/controller/package.json'if os.environ.get('LLHH_COMPONENT')=='controller'else'app/package.json')
if path.exists()and sys.argv[2]not in('overwrite','fresh'):
 assert not path.is_symlink(),'安装目录不安全'
 assert json.loads(path.read_text())['version']==sys.argv[1][1:],'已安装其他版本。安装器不会覆盖或降级现有面板，请使用面板更新；需要切换到旧版时先卸载并使用空白数据目录。'
EXISTING
heading '第3步 / 3  确认安装'
if [[ $EXISTING_ACTION == restore ]];then printf '  恢复安装：保留此面板账户、用户与统计；中转/出口需重新确认环境后开启线路。\n';fi
if [[ $EXISTING_ACTION == overwrite ]];then printf '  覆盖安装：账户、配对、配置和统计保留；线路停止，完成后在网页确认启动。\n';fi
if [[ $EXISTING_ACTION == fresh ]];then
 printf '  警告：全新安装将永久删除本机面板账户、用户、配置、证书和统计。其他软件不删除。\n'
 ask PURGE_CONFIRM '确认清空面板数据，请输入 DELETE：'
 [[ $PURGE_CONFIRM == DELETE ]] || { echo '已取消，原面板未更改。';exit 0; }
fi
printf '  服务器角色：%s\n  安装版本：%s\n  安装方式：自动检查环境、安装依赖并验证管理服务\n' "$ROLE_LABEL" "${VERSION#v}"
if [[ $INTERACTIVE == 1 ]];then
 printf '\n  1) 确认并开始安装\n  0) 取消，不继续安装\n\n'
 while true;do
  ask CONFIRM '请输入 [1/0]：'
  case "$CONFIRM" in 1)break;;0)printf '\n已取消，没有继续安装面板。\n';exit 0;;*)printf '输入无效，请输入1或0。\n';;esac
 done
fi
ASSET="vps-panel-$VERSION.tar.gz"
[[ $INSTALL_ROLE != controller ]] || ASSET="llhh-controller-$VERSION.tar.gz"
BASE="https://github.com/$REPOSITORY/releases/download/$INSTALL_ROLE-$VERSION"
llhh_step '下载并验证安装包'
curl --retry 3 --proto '=https' --tlsv1.2 -fL --connect-timeout 15 --max-time 180 --max-filesize 20971520 "$BASE/$ASSET" -o "$STAGE/$ASSET"
python3 - "$STAGE/$ASSET" "$EXPECTED" "$STAGE/source" "$VERSION" "$INSTALL_ROLE" "$OTHER_INSTALLED" <<'PACKAGE'
import sys,pathlib,hashlib,tarfile,json,sqlite3
archive=pathlib.Path(sys.argv[1]);assert hashlib.sha256(archive.read_bytes()).hexdigest()==sys.argv[2],'发布包校验失败'
target=pathlib.Path(sys.argv[3]);target.mkdir(mode=0o700)
with tarfile.open(archive,'r:gz')as tar:
 members=tar.getmembers();assert len(members)<5000 and sum(m.size for m in members)<40*1024*1024
 names=set()
 for member in members:
  path=pathlib.PurePosixPath(member.name)
  assert member.isfile()and not path.is_absolute()and'..'not in path.parts and'\\'not in member.name and member.name not in names
  names.add(member.name)
 manifest=json.load(tar.extractfile('release-manifest.json'))
 assert manifest.get('format')=='vps-panel-release'and manifest['version']==sys.argv[4][1:]and set(manifest['files'])==names-{'release-manifest.json'},'发布清单不匹配'
 role=sys.argv[5]if len(sys.argv)>5 else'relay'
 if role=='controller':assert manifest.get('component')=='controller'and manifest.get('role')=='controller'and manifest.get('entryPoint')=='apps/controller/src/server.mjs','总控安装包类型错误'
 else:assert manifest.get('component')in(None,'node'),'不能将总控包安装为中转或出口面板'
 if role=='controller'or len(sys.argv)>6 and sys.argv[6]=='1':assert manifest.get('layoutVersion')==1,'此安装包不支持同机独立面板，未修改现有安装'
 package='apps/controller/package.json'if role=='controller'else'package.json'
 assert json.load(tar.extractfile(package))['version']==manifest['version'],'版本不匹配'
 database=pathlib.Path('/var/lib/llhh-controller/panel.sqlite'if role=='controller'else'/var/lib/vps-panel/panel.sqlite')
 if database.exists():
  connection=sqlite3.connect(database.as_uri()+'?mode=ro',uri=True)
  try:assert connection.execute('PRAGMA user_version').fetchone()[0]<=manifest['schemaVersion'],'不能用旧版程序恢复新版数据库'
  finally:connection.close()
 for member in members:
  data=tar.extractfile(member).read()
  if member.name!='release-manifest.json':assert hashlib.sha256(data).hexdigest()==manifest['files'][member.name],'文件校验失败'
  destination=target/member.name;destination.parent.mkdir(parents=True,exist_ok=True)
  with destination.open('xb')as file:file.write(data)
PACKAGE
INSTALL_ARGS=()
[[ $RESTORE == 0 ]] || INSTALL_ARGS+=(--restore)
[[ $EXISTING_ACTION != overwrite ]] || INSTALL_ARGS+=(--reinstall)
if [[ $EXISTING_ACTION == fresh ]];then
 llhh_environment nftables iproute2 util-linux xz-utils
 llhh_step '清除旧面板及其数据'
 UNINSTALL_NODE=$PANEL_BASE/runtime/bin/node
 if [[ ! -x $UNINSTALL_NODE ]] || [[ $("$UNINSTALL_NODE" -p 'process.versions.node.split(".")[0]' 2>/dev/null) != 24 ]];then
  llhh_step '准备清理残缺安装所需的运行环境'
  python3 - "$STAGE/source/config/releases.json" "$STAGE/uninstall-node.json" <<'RUNTIME'
import json,sys,re
item=json.load(open(sys.argv[1]))['node']
assert re.fullmatch(r'https://nodejs.org/dist/v24\.[0-9]+\.[0-9]+/node-v24\.[0-9]+\.[0-9]+-linux-x64.tar.xz',item['url'])
assert re.fullmatch(r'[a-f0-9]{64}',item['sha256'])
json.dump(item,open(sys.argv[2],'w'))
RUNTIME
  NODE_URL=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["url"])' "$STAGE/uninstall-node.json")
  curl --proto '=https' --tlsv1.2 -fSL --retry 3 --connect-timeout 15 --max-time 180 "$NODE_URL" -o "$STAGE/uninstall-node.tar.xz"
  python3 - "$STAGE/uninstall-node.json" "$STAGE/uninstall-node.tar.xz" <<'RUNTIME_CHECK'
import json,sys,hashlib
assert hashlib.sha256(open(sys.argv[2],'rb').read()).hexdigest()==json.load(open(sys.argv[1]))['sha256'],'运行环境校验失败'
RUNTIME_CHECK
  mkdir "$STAGE/uninstall-runtime"
  tar -xJf "$STAGE/uninstall-node.tar.xz" --strip-components=1 -C "$STAGE/uninstall-runtime"
  UNINSTALL_NODE="$STAGE/uninstall-runtime/bin/node"
 fi
 # Use the newly verified cleanup program, not a broken installer left on disk.
 "$UNINSTALL_NODE" "$STAGE/source/src/uninstall.mjs" --purge-data
 for path in "$PANEL_BASE" "$PANEL_ETC" "$PANEL_DATA";do [[ ! -e $path ]] || llhh_stop '旧面板未完整卸载，已停止全新安装。';done
fi
if [[ -n $INSTALL_ROLE ]];then
 python3 -c 'import json,sys;assert json.load(open(sys.argv[1])).get("installRoleArgument"),"这个历史版本在网页中选择角色，不支持 --role 参数"' "$STAGE/source/release-manifest.json"
 INSTALL_ARGS+=(--role "$INSTALL_ROLE")
fi
echo "正在安装：${VERSION#v}"
llhh_step '安装面板与后台服务'
if [[ $INSTALL_ROLE == controller ]];then VPS_CONTROLLER_SOURCE_INSTALL=1 bash "$STAGE/source/install.sh" --source "$STAGE/source" "${INSTALL_ARGS[@]}";else bash "$STAGE/source/install.sh" --source "$STAGE/source" "${INSTALL_ARGS[@]}";fi
printf '%s\n' "$REPOSITORY" >"$PANEL_ETC/repository"
chmod 600 "$PANEL_ETC/repository"
# Track only this generated temporary download, with a content hash.
"$PANEL_BASE/runtime/bin/node" --input-type=module - "${BASH_SOURCE[0]}" "$STAGE/source" <<'RECEIPT'
import{pathToFileURL}from'node:url';
const{registerInstallerArtifact}=await import(pathToFileURL(process.argv[3]+'/src/owned-artifacts.mjs'));
await registerInstallerArtifact(process.argv[2]);
RECEIPT


if [[ $INSTALL_ROLE == controller && -f $PANEL_ETC/stop-controller.fuse ]];then
 python3 - "$PANEL_BASE/install-complete.json" <<'STOPPED'
import json,sys
assert json.load(open(sys.argv[1])).get('managementStopped')is True,'停止状态安装尚未完整验证'
STOPPED
 for unit in agent web;do if systemctl is-active --quiet "$(basename "$PANEL_BASE")-$unit.service";then llhh_stop '总控停止状态未被保留，已停止报告安装完成';fi;done
 heading '安装完成 · 已保留总控停止状态'
 printf '程序和服务配置已验证。输入 llhh，选择总控 → 启动 / 修复管理服务后再访问。\n'
 llhh_done;exit 0
fi
llhh_step '最终验收：检查管理服务和访问入口'
VERIFY_RUNNING_UNITS=(agent web)
SERVICE_SUMMARY="管理器和网页后台已运行"
if [[ $INSTALL_ROLE != controller ]];then VERIFY_RUNNING_UNITS+=(auth worker);SERVICE_SUMMARY="管理器、网页、认证与采集后台已运行";fi
for unit in "${VERIFY_RUNNING_UNITS[@]}";do
 systemctl is-active --quiet "$(basename "$PANEL_BASE")-$unit.service"
done
"$PANEL_BASE/runtime/bin/node" --input-type=module - <<'CHECK'
import{pathToFileURL}from'node:url';const{managementHealth}=await import(pathToFileURL((process.env.LLHH_COMPONENT==='controller'?'/usr/local/lib/llhh-controller':'/usr/local/lib/vps-panel')+'/app/src/management-health.mjs'));
const{agentRequest,retryAgentBusy}=await import(pathToFileURL((process.env.LLHH_COMPONENT==='controller'?'/usr/local/lib/llhh-controller':'/usr/local/lib/vps-panel')+'/app/src/agent-client.mjs'));
await retryAgentBusy(()=>agentRequest('sync-panel-guard'));
await managementHealth({attempts:30});
CHECK
heading 'LLHH 安装完成 · 管理服务验收通过'
printf '  服务器角色：%s\n  安装版本：%s\n\n  [通过] %s\n  [通过] 管理入口与访问响应检查\n\n' "$ROLE_LABEL" "${VERSION#v}" "$SERVICE_SUMMARY"
printf '面板地址：\n'
if [[ -f $PANEL_DATA/.bootstrap.json ]];then
 ORIGIN=$(sed -n 's/^VPS_ORIGIN=//p' $PANEL_ETC/web.env)
 runuser -u "$(basename "$PANEL_BASE")" -- env VPS_DATA_DIR=$PANEL_DATA VPS_HTTP_FALLBACK="$(sed -n 's/^VPS_HTTP_FALLBACK=//p' $PANEL_ETC/web.env)" VPS_ORIGIN="$ORIGIN" $PANEL_BASE/runtime/bin/node $PANEL_BASE/app/src/first-login.mjs
else
 if command -v llhh >/dev/null;then llhh "$LLHH_COMPONENT" address;else "$PANEL_BASE/runtime/bin/node" "$PANEL_BASE/app/src/cli.mjs" address;fi
fi
printf '\n下一步：打开上面的地址，按网页引导设置账号、证书与配对。\n首次激活链接请查看上方输出，请勿转发。\n代理线路请在网页内完成配置后确认开启。\nSSH备用管理：llhh\n'

llhh_done
