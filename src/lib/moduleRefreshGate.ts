// Share one in-flight refresh across timer, focus, and simultaneous image errors.
// A short cooldown bounds retries when Storage is unavailable.
export function createModuleRefreshGate(now:()=>number=Date.now) {
 let pending:Promise<void>|null=null,lastStarted=-Infinity
 return (refresh:()=>Promise<void>):Promise<void>=>{
  if(pending)return pending
  if(now()-lastStarted<5000)return Promise.resolve()
  lastStarted=now()
  pending=Promise.resolve().then(refresh).finally(()=>{pending=null})
  return pending
 }
}
