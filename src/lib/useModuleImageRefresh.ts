import { useCallback, useEffect, useRef } from 'react'
import { createModuleRefreshGate } from './moduleRefreshGate'

export function useModuleImageRefresh(refresh:()=>Promise<void>,onError:(message:string)=>void,enabled=true) {
 const latest=useRef({refresh,onError,enabled}),gate=useRef(createModuleRefreshGate())
 useEffect(()=>{latest.current={refresh,onError,enabled}},[refresh,onError,enabled])
 const run=useCallback(()=>{
  if(!latest.current.enabled||document.visibilityState!=='visible')return
  void gate.current(()=>latest.current.refresh()).catch(e=>latest.current.onError(e instanceof Error?e.message:'圖片更新失敗'))
 },[])
 useEffect(()=>{
  if(!enabled)return
  const timer=window.setInterval(run,45000)
  window.addEventListener('focus',run)
  document.addEventListener('visibilitychange',run)
  return()=>{window.clearInterval(timer);window.removeEventListener('focus',run);document.removeEventListener('visibilitychange',run)}
 },[enabled,run])
 return run
}
