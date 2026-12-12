import{lineUsage}from'./line-usage.mjs';
import{controllerManaged}from'./controller-mode.mjs';

// Read-only discovery endpoint. Enrollment and user snapshots use separate authenticated machine routes.
export function nodeCapabilities(store){
 return{contractVersion:1,nodeId:store.get('identity'),serverName:store.get('settings').serverName,role:store.get('settings').role,
  management:{mode:controllerManaged(store)?'controller':'standalone',controllerImplemented:true},protocols:['vmess','hy2','trojan'],exits:['direct','att'],
  telemetry:{lineUsage:true,userUsage:!controllerManaged(store),lastOnline:!controllerManaged(store),speedUnit:'bytes/second',trafficUnit:'bytes'},
  remoteConfiguration:false};
}
export function nodeSnapshot(store){
 return{...nodeCapabilities(store),generatedAt:store.clock(),lineUsage:lineUsage(store),workerHealth:store.get('worker-health')||null};
}
