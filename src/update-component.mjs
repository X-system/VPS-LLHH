export function updateComponent(role){
 if(!['relay','exit','controller'].includes(role))throw new Error('安装角色错误');
 const controller=role==='controller';
 return{
  role,packagePath:controller?'apps/controller/package.json':'package.json',
  archive:version=>(controller?'llhh-controller-v':'vps-panel-v')+version+'.tar.gz',
  units:(controller?['web','agent']:['web','worker','auth','agent']).map(name=>(controller?'llhh-controller-':'vps-panel-')+name),
  unitModule:controller?'apps/controller/src/service-units.mjs':'src/service-units.mjs',
  unitExport:controller?'controllerServiceUnits':'serviceUnits',
  menu:controller?'apps/controller/config/llhh':'config/vps-panel',
  runtimeComponents:controller?['node']:['node','xray','hysteria']
 };
}
export function checkComponentManifest(manifest,{role,version}){
 const component=updateComponent(role);
 if(manifest.version!==version||manifest.runtimeMajor!==24||manifest.schemaVersion!==2||
  (role==='controller'?manifest.component!=='controller'||manifest.role!=='controller'||manifest.entryPoint!=='apps/controller/src/server.mjs':manifest.component&&manifest.component!=='node'))throw new Error('发布包与当前面板类型或版本不匹配');
 return component;
}

export function checkCoexistenceManifest(manifest,{role,otherInstalled=false}){
 if((role==='controller'||otherInstalled)&&manifest.layoutVersion!==1)throw new Error('此安装包不支持独立共存目录，不能覆盖当前面板；另一套面板未改动');
}
