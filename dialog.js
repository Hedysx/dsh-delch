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
    if modeName is "range" then
      set answer to display dialog msg & return & return & "输入 0 删除整个会话，或输入起始轮次删除至末尾。" default answer "" buttons {"取消", "预览"} default button "预览" cancel button "取消" with title "选择删除范围"
      return "input:" & (text returned of answer)
    else if modeName is "busy" then
      display dialog msg & return & return & "会话正在使用。请先保存工作，完全退出 Harness（⌘Q），再回到此窗口点继续。退出不会自动删除。" buttons {"取消", "继续"} default button "取消" cancel button "取消" with title "等待释放会话"
    else if modeName is "attachment" then
      set answer to display dialog "同时删除以下附件对象？无法排除外部引用。" & return & msg buttons {"取消", "保留", "同时删除"} default button "保留" cancel button "取消" with title "关联附件"
      if (button returned of answer) is "保留" then return "keep"
    else if modeName is "confirm" then
      display dialog msg buttons {"取消", "永久删除"} default button "取消" cancel button "取消" with title "确认永久删除" with icon caution
    else
      display dialog msg buttons {"知道了"} default button "知道了" with title "会话清理"
    end if
    return "ok"
  on error number -128
    return "cancel"
  end try
end run`
async function ask(mode,text){
  const {stdout}=await execute('/usr/bin/osascript',['-e',script,mode,text],{timeout:300000})
  const value=stdout.trim()
  if(value==='cancel')throw Error('cancel')
  if(mode==='range'){check(value.startsWith('input:'));return value.slice(6)}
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
  if(await deleteFlow({root:homedir()+'/.dsh',id,release,lock:tryLockExclusive,ask,validate}))
    await ask('notice','指定记录已永久删除。若列表尚未刷新，请重启 Harness。')
}catch(e){
  if(e.message!=='cancel')await ask('notice',e.message==='会话仍被占用，未删除。'?e.message:'操作未完成。请检查会话是否已保存、存在分支引用或仍被占用。若已确认删除，请核对结果。').catch(()=>{})
}
}
