import{lineUsage}from'./line-usage.mjs';

// Read-only discovery endpoint. Enrollment and user snapshots use separate authenticated machine routes.
export function nodeCapabilities(store){
 return{contractVersion:1,nodeId:store.get('identity'),serverName:store.get('settings').serverName,role:store.get('settings').role,
  management:{mode:store.get('controller-binding')?'controller':'standalone',controllerImplemented:true},protocols:['vmess','hy2'],exits:['direct','att'],
  telemetry:{lineUsage:true,userUsage:!store.get('controller-binding'),lastOnline:!store.get('controller-binding'),speedUnit:'bytes/second',trafficUnit:'bytes'},
  remoteConfiguration:false};
}
export function nodeSnapshot(store){
 return{...nodeCapabilities(store),generatedAt:store.clock(),lineUsage:lineUsage(store),workerHealth:store.get('worker-health')||null};
}
