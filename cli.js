#!/usr/bin/env node
import {createInterface} from 'node:readline/promises'
import {createRequire} from 'node:module'
import {homedir} from 'node:os'
import {randomBytes} from 'node:crypto'
import {scan,plan,commit,check,supportsHarness} from './store.js'

const safe=s=>JSON.stringify(s).replace(/[\p{Cf}\u007f-\u009f]/gu,c=>'\\u'+c.codePointAt(0).toString(16))
async function run(){
  check(process.platform==='darwin' && process.getuid()!==0 && process.stdin.isTTY && process.stdout.isTTY)
  const require=createRequire('/Applications/DeepSeek Harness.app/Contents/Resources/app/dsh/package.json')
  check(supportsHarness(require('../package.json').version))
  const {tryLockExclusive}=require('@deepseek-ai/node-addon-system/flock')
  const rl=createInterface({input:process.stdin,output:process.stdout})
  const ask=q=>rl.question(q)
  try{
    if(await ask('请完全退出所有 Harness 实例。已退出请输入 YES ＞ ')!=='YES')return
    const all=scan(homedir()+'/.dsh')
    all.forEach((a,i)=>console.log(i+1,a.id,safe(a.h.cwd),safe(a.h.createdAt),a.starts.length+' 轮'))
    const index=await ask('会话编号（回车取消）＞ ')
    if(!index)return
    const a=all[Number(index)-1]
    check(a)
    a.starts.forEach((i,j)=>console.log(j+1,safe(a.rows[i].time)))
    const input=await ask('0 删除整个会话，或输入起始轮次，包含该轮及之后全部内容 ＞ ')
    if(!/^\d+$/.test(input))return
    const p=plan(all,a,Number(input)), selected=new Set()
    if(p.cut){
      const {type,...header}=a.h
      const {restoreReleasedV4Artifact}=require('@deepseek-ai/dsh-session-format-v3-to-v4')
      const {KNOWN_SESSION_EVENT_TYPES}=require('@deepseek-ai/dsh-session')
      restoreReleasedV4Artifact({header,events:a.rows.slice(1,p.cut),inheritedEventCount:0},KNOWN_SESSION_EVENT_TYPES)
    }
    console.log(a.id,p.cut?'从第 '+input+' 轮删至末尾':'整个会话',safe(a.path))
    for(const f of p.files){
      console.log(f.optional?'候选文件（可能为原件或仍被使用）':'同步清理缓存',safe(f.path))
      if(f.optional && await ask('如确认归属且不再需要，请完整输入绝对路径，回车保留 ＞ ')===f.path)selected.add(f.path)
    }
    const token='DELETE '+randomBytes(4).toString('hex')
    if(await ask('永久删除，无法撤销。输入 '+token+' 确认 ＞ ')!==token)return
    await commit(p,selected,tryLockExclusive)
    console.log('已删除指定记录及选定文件。')
  }finally{rl.close()}
}
run().catch(e=>{console.error('操作停止，若已确认请检查是否部分完成。',safe(e.message));process.exitCode=1})
