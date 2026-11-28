import{digest}from'./security.mjs';
import{enqueueEvent}from'./bark.mjs';
const WINDOW=60000,BLOCK=5*60000,MAX=8;
export function createLoginProtection(store){
 function state(){const entrance=store.get('entrance').value,saved=store.get('login-protection');return saved?.entrance===entrance?saved:{entrance,clients:{}};}
 function save(value){value.clients=Object.fromEntries(Object.entries(value.clients).filter(([,v])=>store.clock()-v.at<86400000).slice(-4096));store.set('login-protection',value);}
 function release(value,key,record){
  if(record.blockedUntil&&record.blockedUntil<=store.clock()&&!record.released){record.released=true;enqueueEvent(store,'monitor.recovered',{sourceType:'login.failures',line:'面板登录保护',body:'该来源的5分钟临时登录限制已结束。解封后再次登录失败将自动更换安全入口；正常登录不会触发更换。'},{key:'login.released.'+value.entrance+'.'+key,cooldown:0});}
 }
 return{
  check(address){const value=state(),key=digest(String(address)),record=value.clients[key];if(!record)return{blocked:false};release(value,key,record);save(value);return{blocked:record.blockedUntil>store.clock(),retryAfter:Math.max(0,Math.ceil((record.blockedUntil-store.clock())/1000))};},
  failure(address){
   const now=store.clock(),value=state(),key=digest(String(address));let record=value.clients[key]||{start:now,count:0,at:now};
   if(record.blockedUntil>now)return{blocked:true,retryAfter:Math.ceil((record.blockedUntil-now)/1000)};
   if(record.blockedUntil&&now>=record.blockedUntil){
    store.audit('解封后再次登录失败，自动轮换入口');store.rotateEntrance({reason:'repeated-login-failures'});store.set('login-protection',null);return{rotated:true};
   }
   if(now-record.start>=WINDOW)record={start:now,count:0,at:now};record.count++;record.at=now;
   if(record.count>=MAX){record.blockedUntil=now+BLOCK;record.released=false;enqueueEvent(store,'login.failures',{line:'面板登录保护',minutes:5,body:'登录面板正在被多轮尝试登录，已禁止该来源5分钟登录。如非本人操作，可能入口已泄露，请立即重置入口；解封后再次异常尝试将自动更换入口。'},{key:'login.blocked.'+value.entrance+'.'+key,cooldown:0});}
   value.clients[key]=record;save(value);return{blocked:record.blockedUntil>now,retryAfter:record.blockedUntil?Math.ceil((record.blockedUntil-now)/1000):0};
  },
  success(address){const value=state();delete value.clients[digest(String(address))];save(value);},
  tick(){const value=state();for(const[key,record]of Object.entries(value.clients))release(value,key,record);save(value);}
 };
}
