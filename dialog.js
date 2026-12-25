import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {host,dataRoot,supportedOS,lockFor,windows} from './platform.js'
import {deleteFlow} from './delete-flow.js'
import {check,supportsHarness} from './store.js'
import {windowsAsk} from './windows-dialog.js'
const execute=promisify(execFile)
// Only constant program text runs. All display text travels as argv.
const script=`on run argv
  set modeName to item 1 of argv
  set msg to item 2 of argv
  try
    if modeName is "confirm" then
      set optionsList to {"取消", "删除"}
      if (item 3 of argv) is "yes" then set optionsList to {"取消", "连同附件删除", "删除"}
      set detail to "删除后无法恢复。"
      if (item 3 of argv) is "yes" then set detail to "删除后无法恢复。「删除」保留附件。"
      set answer to display alert msg message detail as informational buttons optionsList default button "取消" cancel button "取消"
      return button returned of answer
    else
      display dialog msg buttons {"知道了"} default button "知道了" with title "会话清理"
    end if
    return "ok"
  on error number -128
    return "cancel"
  end try
end run`
async function ask(mode,text,count){
  if(windows)return windowsAsk(mode,text,count)
  const {stdout}=await execute('/usr/bin/osascript',['-e',script,mode,text,count?'yes':'no'],{timeout:300000})
  const value=stdout.trim()
  if(value==='cancel')throw Error('cancel')
  if(mode==='confirm'){
    if(value==='删除')return {choice:'0',include:false}
    if(value==='连同附件删除'&&count>0)return {choice:'0',include:true}
    return false
  }
  return value==='ok'
}
export async function timedFlush(flush,ms=15000){
  let timer
  try{
    return await Promise.race([flush(),new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('会话保存超时，未删除。请稍后重试。')),ms)
    })])
  }finally{clearTimeout(timer)}
}
export async function runDeletion(id,release,flush,progress=()=>{}){
try{
  const r=host()
  check(supportedOS()&&supportsHarness(r('../package.json').version))
  const tryLockExclusive=lockFor(r)
  const validate=(a,cut)=>{
    const {type,...header}=a.h
    r('@deepseek-ai/dsh-session-format-v3-to-v4').restoreReleasedV4Artifact(
      {header,events:a.rows.slice(1,cut),inheritedEventCount:0},r('@deepseek-ai/dsh-session').KNOWN_SESSION_EVENT_TYPES)
  }
  progress('正在保存会话')
  if(flush)check(await (windows?timedFlush(flush):flush()))
  progress('正在检查会话和附件')
  const confirm=async(...args)=>{
    progress('等待确认，请用 Alt+Tab 切换到会话清理窗口')
    const answer=await ask(...args)
    progress('正在复核并清理会话')
    return answer
  }
  await deleteFlow({root:dataRoot(),id,release,lock:tryLockExclusive,ask:confirm,validate})
}catch(e){
  progress('等待关闭操作提示')
  if(e.message!=='cancel')await ask('notice',/^(会话仍被占用|会话保存超时|找不到 Harness)/.test(e.message)?e.message:'操作未完成。请检查会话是否已保存、存在分支引用或仍被占用。若已确认删除，请核对结果。').catch(()=>{})
}
}
