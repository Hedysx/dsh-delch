import {runDeletion} from './dialog.js'
import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {validId} from './delete-flow.js'
import {supportedOS,windows} from './platform.js'
let active=false
export async function requestDelete({rawInput,signal,agent},tracker){
  const id=agent?.session?.id
  if(rawInput.trim()||active||signal?.aborted||!supportedOS()||!validId(id))
    return {kind:'error',text:'请从会话菜单发起删除，并先关闭已有的清理窗口。'}
  active=true
  try{
    const release=tracker?.forAgent(agent)
    if(release||windows){
      // Allow commands.execute to append command/done before closing the writer.
      setImmediate(async()=>{
        try{
          await runDeletion(id,release,release&&(()=>agent.ctx.sessions.flush(agent.session)))
        }finally{active=false}
      })
      return {kind:'success',text:'请核对对话标题。确认后将关闭并清理此会话。'}
    }
    const child=spawn(process.execPath,[fileURLToPath(new URL('./delete-helper.js',import.meta.url)),id],{
      cwd:'/',detached:true,stdio:'ignore',env:{HOME:process.env.HOME,PATH:'/usr/bin:/bin',ELECTRON_RUN_AS_NODE:'1'}
    })
    child.once('exit',()=>{active=false})
    await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject)})
    child.unref()
    return {kind:'success',text:'请在本机清理窗口核对会话并确认。'}
  }catch{active=false;return {kind:'error',text:'无法打开清理窗口。'}}
}
