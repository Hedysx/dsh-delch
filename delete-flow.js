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
  let {all,a}=read()
  if(!release&&!await available(a,lock)){
    if(!await ask('busy',summary(a)))return false
    ;({all,a}=read())
    if(!await available(a,lock))throw Error('会话仍被占用，未删除。')
  }
  const choice=await ask('range',summary(a))
  if(choice===null)return false
  check(/^(0|[1-9]\d*)$/.test(choice))
  const p=plan(all,a,Number(choice))
  if(p.cut)validate(a,p.cut)
  const selected=new Set()
  for(const file of p.files){
    if(!file.optional)continue
    // Never offer project files in this dialog. Log paths do not prove ownership.
    if(!file.path.startsWith(root+'/attachments/v1/objects/'))continue
    if(await ask('attachment',file.path))selected.add(file.path)
  }
  const scope=p.cut?'从第 '+choice+' 轮删除至末尾':'删除整个会话'
  if(!await ask('confirm',summary(a)+'\n'+scope+'\n删除附件 '+selected.size+' 个。保留工作区文件。\n无法撤销。'))return false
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
