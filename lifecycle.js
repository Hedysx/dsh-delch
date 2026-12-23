import {check} from './store.js'

// rc.4 only returns the disposer to the create/resume caller. Observe the
// instance at that boundary, retaining neither session IDs nor closed agents.
export function trackAgents(registry){
  const handles=new WeakMap(),restore=[]
  let enabled=true
  function stop(){
    enabled=false
    for(const undo of restore.reverse())undo()
  }
  try{
    for(const key of ['create','resume']){
      const prior=Object.getOwnPropertyDescriptor(registry,key)
      const original=prior?.value??Object.getPrototypeOf(registry)[key]
      check(typeof original==='function'&&(!prior||prior.configurable))
      function observed(...args){
        const result=Reflect.apply(original,this,args)
        result.then(handle=>{
          if(enabled&&handle?.agent?.session&&typeof handle.dispose==='function')
            handles.set(handle.agent.session,handle)
        },()=>{})
        return result
      }
      Object.defineProperty(registry,key,{configurable:true,writable:true,value:observed})
      restore.push(()=>{
        if(Object.getOwnPropertyDescriptor(registry,key)?.value!==observed)return
        if(prior)Object.defineProperty(registry,key,prior)
        else delete registry[key]
      })
    }
  }catch(e){stop();throw e}
  return {stop,forAgent(agent){
    const session=agent?.session,handle=handles.get(session)
    if(!enabled||!handle)return
    return async snapshot=>{
      const {id}=snapshot
      const live=handle.agent
      const activity=await live.ctx.waterfall('workspace/session-activity',{sessionId:id},()=>Promise.resolve([]))
      check(activity.length===0)
      check(enabled&&handles.get(session)===handle&&session.id===id&&
        registry.get(id)?.session===session&&live.session===session&&
        live.status==='idle'&&(!live.phase||live.phase.kind==='idle')&&
        session.seq===snapshot.rows.length-1)
      handles.delete(session)
      await handle.dispose()
      check(enabled&&!registry.get(id))
    }
  }}
}
