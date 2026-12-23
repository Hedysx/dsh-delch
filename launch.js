import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {validId} from './delete-flow.js'
let active=false
export async function requestDelete({rawInput,signal,agent}){
  const id=agent?.session?.id
  if(rawInput.trim()||active||signal?.aborted||process.platform!=='darwin'||!validId(id))
    return {kind:'error',text:'请从会话菜单发起删除，并先关闭已有的清理窗口。'}
  active=true
  try{
    const child=spawn(process.execPath,[fileURLToPath(new URL('./delete-helper.js',import.meta.url)),id],{
      cwd:'/',detached:true,stdio:'ignore',env:{HOME:process.env.HOME,PATH:'/usr/bin:/bin',ELECTRON_RUN_AS_NODE:'1'}
    })
    child.once('exit',()=>{active=false})
    await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject)})
    child.unref()
    return {kind:'success',text:'请在本机清理窗口核对会话并确认。'}
  }catch{active=false;return {kind:'error',text:'无法打开清理窗口。'}}
}
