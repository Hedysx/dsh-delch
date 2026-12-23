import {openSync,closeSync,constants} from 'node:fs'
import {scan,plan,commit,check} from './store.js'

export const validId=id=>typeof id==='string'&&/^(session-)?[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)
const clean=x=>String(x).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,' ').slice(0,100)
function summary(a){
  const title=a.rows.findLast(r=>r.type==='session/title')?.data?.title
  return [clean(title||'未命名对话'),a.id,'共 '+a.starts.length+' 轮'].join('\n')
}
async function available(a,lock){
  const fd=openSync(a.lock,constants.O_RDWR|constants.O_NOFOLLOW)
  try{await lock(fd);return true}
  catch(e){if(['EAGAIN','EWOULDBLOCK'].includes(e.code))return false;throw e}
  finally{closeSync(fd)}
}
export async function deleteFlow({root,id,lock,ask,validate,release}){
  check(validId(id))
  const read=()=>{
    const all=scan(root),a=all.find(item=>item.id===id)
    check(a)
    return {all,a}
  }
  const {all,a}=read()
  if(!release&&!await available(a,lock))throw Error('会话仍被占用，未删除。请停止任务或重启 Harness 后重试。')
  const attachment=f=>f.optional&&f.path.startsWith(root+'/attachments/v1/objects/')
  const whole=plan(all,a,0)
  const count=whole.files.filter(attachment).length
  const answer=await ask('confirm',summary(a)+'\n工作区文件保留。删除无法撤销。'+
    (count?'\n可选同时删除范围内未发现复用的附件（最多 '+count+' 个，可能有外部引用）。':''),count)
  if(!answer)return false
  const {choice,include}=answer
  check(typeof choice==='string'&&/^(0|[1-9]\d*)$/.test(choice)&&typeof include==='boolean')
  const p=choice==='0'?whole:plan(all,a,Number(choice))
  if(p.cut)validate(a,p.cut)
  const selected=new Set(include?p.files.filter(attachment).map(f=>f.path):[])
  if(release){
    // Reject changed data before closing, then recheck after the writer drains.
    check(read().a.stamp===a.stamp)
    await release(a)
    const next=read()
    check(next.a.path===a.path&&next.a.raw===a.raw)
    const fresh=plan(next.all,next.a,Number(choice))
    check(fresh.cut===p.cut&&JSON.stringify(fresh.files.filter(f=>f.optional))===
      JSON.stringify(p.files.filter(f=>f.optional)))
    await commit(fresh,selected,lock)
  }else await commit(p,selected,lock)
  return true
}
