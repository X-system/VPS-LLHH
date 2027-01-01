export const defaults={
  "initializationUntil": 0,
  "active": "system",
  "system": {
    "events": [
      "monitor.recovered",
      "monitor.unresolved",
      "monitor.closed",
      "entrance.rotated",
      "panel.changed",
      "login.failures",
      "user.quota",
      "user.online-ip",
      "host.bandwidth",
      "host.cpu",
      "host.memory",
      "host.disk",
      "service.failed",
      "certificate.failed",
      "maintenance.failed",
      "service.started",
      "service.stopped",
      "service.recovered",
      "update.status"
    ],
    "rules": {
      "hostRules": [
        {
          "id": "host.cpu",
          "metric": "cpuPercent",
          "threshold": 90,
          "windowSeconds": 300,
          "cooldownSeconds": 1800,
          "enabled": true
        },
        {
          "id": "host.memory",
          "metric": "memoryPercent",
          "threshold": 90,
          "windowSeconds": 300,
          "cooldownSeconds": 1800,
          "enabled": true
        },
        {
          "id": "host.disk",
          "metric": "diskPercent",
          "threshold": 90,
          "windowSeconds": 60,
          "cooldownSeconds": 3600,
          "enabled": true
        },
        {
          "id": "host.bandwidth.up",
          "type": "host.bandwidth",
          "metric": "uploadMbps",
          "capacity": true,
          "threshold": 90,
          "windowSeconds": 600,
          "cooldownSeconds": 1800,
          "enabled": true
        },
        {
          "id": "host.bandwidth.down",
          "type": "host.bandwidth",
          "metric": "downloadMbps",
          "capacity": true,
          "threshold": 90,
          "windowSeconds": 600,
          "cooldownSeconds": 1800,
          "enabled": true
        }
      ],
      "userRules": {
        "spikePercent": 80,
        "spikeSeconds": 60,
        "bandwidthPercent": 50,
        "bandwidthSeconds": 600,
        "cooldownSeconds": 1800
      }
    },
    "templates": {
      "monitor.recovered": {
        "title": "【{server}】恢复提醒",
        "body": "{detail}"
      },
      "monitor.unresolved": {
        "title": "【{server}】异常未恢复提醒",
        "body": "{detail}"
      },
      "monitor.closed": {
        "title": "【{server}】监控结束提醒",
        "body": "{detail}"
      },
      "entrance.rotated": {
        "title": "【{server}】安全入口更新提醒",
        "body": "{detail}"
      },
      "panel.changed": {
        "title": "【{server}】面板设置变更提醒",
        "body": "{detail}"
      },
      "login.failures": {
        "title": "【{server}】登录安全提醒",
        "body": "{detail}"
      },
      "user.quota": {
        "title": "【{server}】异常提醒",
        "body": "{detail}"
      },
      "user.online-ip": {
        "title": "LLHH",
        "body": "{detail}"
      },
      "host.bandwidth": {
        "title": "【{server}】异常提醒",
        "body": "{detail}"
      },
      "host.cpu": {
        "title": "【{server}】异常提醒",
        "body": "{detail}"
      },
      "host.memory": {
        "title": "【{server}】异常提醒",
        "body": "{detail}"
      },
      "host.disk": {
        "title": "【{server}】异常提醒",
        "body": "{detail}"
      },
      "service.failed": {
        "title": "【{server}】异常提醒",
        "body": "{detail}"
      },
      "certificate.failed": {
        "title": "【{server}】异常提醒",
        "body": "{detail}"
      },
      "maintenance.failed": {
        "title": "【{server}】异常提醒",
        "body": "{detail}"
      },
      "service.started": {
        "title": "【{server}】线路启动提醒",
        "body": "{detail}"
      },
      "service.stopped": {
        "title": "【{server}】线路停止提醒",
        "body": "{detail}"
      },
      "service.recovered": {
        "title": "【{server}】恢复提醒",
        "body": "{detail}"
      },
      "update.status": {
        "title": "【{server}】更新状态提醒",
        "body": "{detail}"
      }
    }
  },
  "custom": {
    "events": [
      "monitor.recovered",
      "monitor.unresolved",
      "monitor.closed",
      "entrance.rotated",
      "panel.changed",
      "login.failures",
      "user.quota",
      "user.online-ip",
      "host.bandwidth",
      "host.cpu",
      "host.memory",
      "host.disk",
      "service.failed",
      "certificate.failed",
      "maintenance.failed",
      "service.started",
      "service.stopped",
      "service.recovered",
      "update.status"
    ],
    "rules": {
      "hostRules": [
        {
          "id": "host.cpu",
          "metric": "cpuPercent",
          "threshold": 90,
          "windowSeconds": 300,
          "cooldownSeconds": 1800,
          "enabled": true
        },
        {
          "id": "host.memory",
          "metric": "memoryPercent",
          "threshold": 90,
          "windowSeconds": 300,
          "cooldownSeconds": 1800,
          "enabled": true
        },
        {
          "id": "host.disk",
          "metric": "diskPercent",
          "threshold": 90,
          "windowSeconds": 60,
          "cooldownSeconds": 3600,
          "enabled": true
        },
        {
          "id": "host.bandwidth.up",
          "type": "host.bandwidth",
          "metric": "uploadMbps",
          "capacity": true,
          "threshold": 90,
          "windowSeconds": 600,
          "cooldownSeconds": 1800,
          "enabled": true
        },
        {
          "id": "host.bandwidth.down",
          "type": "host.bandwidth",
          "metric": "downloadMbps",
          "capacity": true,
          "threshold": 90,
          "windowSeconds": 600,
          "cooldownSeconds": 1800,
          "enabled": true
        }
      ],
      "userRules": {
        "spikePercent": 80,
        "spikeSeconds": 60,
        "bandwidthPercent": 50,
        "bandwidthSeconds": 600,
        "cooldownSeconds": 1800
      }
    },
    "templates": {
      "monitor.recovered": {
        "title": "【{server}】恢复提醒",
        "body": "{detail}"
      },
      "monitor.unresolved": {
        "title": "【{server}】异常未恢复提醒",
        "body": "{detail}"
      },
      "monitor.closed": {
        "title": "【{server}】监控结束提醒",
        "body": "{detail}"
      },
      "entrance.rotated": {
        "title": "【{server}】安全入口更新提醒",
        "body": "{detail}"
      },
      "panel.changed": {
        "title": "【{server}】面板设置变更提醒",
        "body": "{detail}"
      },
      "login.failures": {
        "title": "【{server}】登录安全提醒",
        "body": "{detail}"
      },
      "user.quota": {
        "title": "【{server}】异常提醒",
        "body": "{detail}"
      },
      "user.online-ip": {
        "title": "LLHH",
        "body": "{detail}"
      },
      "host.bandwidth": {
        "title": "【{server}】异常提醒",
        "body": "{detail}"
      },
      "host.cpu": {
        "title": "【{server}】异常提醒",
        "body": "{detail}"
      },
      "host.memory": {
        "title": "【{server}】异常提醒",
        "body": "{detail}"
      },
      "host.disk": {
        "title": "【{server}】异常提醒",
        "body": "{detail}"
      },
      "service.failed": {
        "title": "【{server}】异常提醒",
        "body": "{detail}"
      },
      "certificate.failed": {
        "title": "【{server}】异常提醒",
        "body": "{detail}"
      },
      "maintenance.failed": {
        "title": "【{server}】异常提醒",
        "body": "{detail}"
      },
      "service.started": {
        "title": "【{server}】线路启动提醒",
        "body": "{detail}"
      },
      "service.stopped": {
        "title": "【{server}】线路停止提醒",
        "body": "{detail}"
      },
      "service.recovered": {
        "title": "【{server}】恢复提醒",
        "body": "{detail}"
      },
      "update.status": {
        "title": "【{server}】更新状态提醒",
        "body": "{detail}"
      }
    }
  },
  "enabled": true,
  "availableEvents": {
    "monitor.recovered": "监控项目已恢复",
    "monitor.unresolved": "异常超过一小时未恢复",
    "monitor.closed": "异常监控已结束",
    "entrance.rotated": "安全入口已更新",
    "panel.changed": "管理连接已变更",
    "login.failures": "登录失败过于频繁",
    "user.quota": "用户流量接近额度",
    "user.online-ip": "在线 IP 异常提醒",
    "host.bandwidth": "线路持续高占用",
    "host.cpu": "CPU 持续高占用",
    "host.memory": "内存持续高占用",
    "host.disk": "磁盘空间不足",
    "service.failed": "服务异常",
    "certificate.failed": "证书续签失败",
    "maintenance.failed": "维护操作失败",
    "service.started": "线路已启动",
    "service.stopped": "线路已停止",
    "service.recovered": "线路已恢复",
    "update.status": "更新状态提醒"
  },
  "variables": [
    "server",
    "event",
    "detail",
    "line",
    "status",
    "threshold",
    "minutes",
    "current",
    "user",
    "port"
  ],
  "monitoring": {
    "state": "unconfigured",
    "configured": false,
    "label": "待配置Bark"
  }
};
const defaultRules=defaults.system.rules.hostRules,templateVariables=defaults.variables;class HttpError extends Error{constructor(code,msg){super(msg)}}
export function validateAlertRules(input){
 if(!input||!Array.isArray(input.hostRules)||input.hostRules.length!==defaultRules.length||!input.userRules)throw new Error('告警规则格式错误');
 const seen=new Set();
 const hostRules=input.hostRules.map(value=>{
  const base=defaultRules.find(rule=>rule.id===value.id);if(!base||seen.has(value.id)||typeof value.enabled!=='boolean')throw new Error('告警规则标识错误');seen.add(value.id);
  const unit=base.capacity&&value.unit==='mbps'?'mbps':'percent';
  for(const[key,min,max]of[['threshold',unit==='mbps'?0.001:1,unit==='mbps'?1000000:100],['windowSeconds',10,3600],['cooldownSeconds',60,86400]])if(!(key==='threshold'&&unit==='mbps'?Number.isFinite(value[key]):Number.isInteger(value[key]))||value[key]<min||value[key]>max)throw new Error('告警阈值或时间范围错误');
  return{...base,enabled:value.enabled,...(base.capacity?{unit}:{}),threshold:value.threshold,windowSeconds:value.windowSeconds,cooldownSeconds:value.cooldownSeconds};
 });
 const userRules={};for(const[key,min,max]of[['spikePercent',1,100],['spikeSeconds',5,3600],['bandwidthPercent',1,100],['bandwidthSeconds',5,3600],['cooldownSeconds',60,86400]]){
  const value=input.userRules[key];if(!Number.isInteger(value)||value<min||value>max)throw new Error('用户告警阈值或时间错误');userRules[key]=value;
 }
 return{hostRules,userRules};
}
export function validateTemplate(item){
 for(const[field,max]of[['title',120],['body',2000]]){const text=item?.[field];if(typeof text!=='string'||!text.trim()||text.length>max||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text))throw new HttpError(400,'报警标题或正文格式不正确');for(const match of text.matchAll(/\{([^{}]+)\}/g))if(!templateVariables.includes(match[1]))throw new HttpError(400,'未知模板变量：'+match[1]);}
 return{title:item.title.trim(),body:item.body.trim()};
}
