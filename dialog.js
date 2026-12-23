import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {homedir} from 'node:os'
import {createRequire} from 'node:module'
import {deleteFlow} from './delete-flow.js'
import {check} from './store.js'
const execute=promisify(execFile)
// Only constant program text runs. All display text travels as argv.
const script=`on run argv
  set modeName to item 1 of argv
  set msg to item 2 of argv
  try
    if modeName is "confirm" then
      set optionsList to {"取消", "删除"}
      if (item 3 of argv) is "yes" then set optionsList to {"取消", "连同附件删除", "删除"}
      set answer to display dialog msg & return & return & "0 删除整个对话，输入轮次则从该轮删到末尾。「删除」保留附件。" default answer "0" buttons optionsList default button "取消" cancel button "取消" with title "删除对话" with icon caution
      return (button returned of answer) & ":" & (text returned of answer)
    else
      display dialog msg buttons {"知道了"} default button "知道了" with title "会话清理"
    end if
    return "ok"
  on error number -128
    return "cancel"
  end try
end run`
async function ask(mode,text,count){
  const {stdout}=await execute('/usr/bin/osascript',['-e',script,mode,text,count?'yes':'no'],{timeout:300000})
  const value=stdout.trim()
  if(value==='cancel')throw Error('cancel')
  if(mode==='confirm'){
    const match=/^(删除|连同附件删除):(0|[1-9]\d*)$/.exec(value)
    check(match)
    return {choice:match[2],include:match[1]==='连同附件删除'}
  }
  return value==='ok'
}
export async function runDeletion(id,release,flush){
try{
  const r=createRequire('/Applications/DeepSeek Harness.app/Contents/Resources/app/dsh/package.json')
  check(process.platform==='darwin'&&process.getuid()!==0&&r('../package.json').version==='0.3.0-rc.4')
  const {tryLockExclusive}=r('@deepseek-ai/node-addon-system/flock')
  const validate=(a,cut)=>{
    const {type,...header}=a.h
    r('@deepseek-ai/dsh-session-format-v3-to-v4').restoreReleasedV4Artifact(
      {header,events:a.rows.slice(1,cut),inheritedEventCount:0},r('@deepseek-ai/dsh-session').KNOWN_SESSION_EVENT_TYPES)
  }
  if(flush)check(await flush())
  await deleteFlow({root:homedir()+'/.dsh',id,release,lock:tryLockExclusive,ask,validate})
}catch(e){
  if(e.message!=='cancel')await ask('notice',e.message?.startsWith('会话仍被占用')?e.message:'操作未完成。请检查会话是否已保存、存在分支引用或仍被占用。若已确认删除，请核对结果。').catch(()=>{})
}
}
