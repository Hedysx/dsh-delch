import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdtempSync,realpathSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import {scan} from './store.js'
import {trackAgents} from './lifecycle.js'
import {deleteFlow} from './delete-flow.js'
const r=createRequire('/Applications/DeepSeek Harness.app/Contents/Resources/app/dsh/package.json')
test('release one rc.4 writer without quitting the host',async t=>{
 const root=mkdtempSync(realpathSync(tmpdir())+'/delch-live-')
 t.after(()=>rmSync(root,{recursive:true}))
 const ctx=new (r('@deepseek-ai/cordis').Context)()
 for(const key of ['session-persistence-jsonl','session-data-persisted','session-store','session-projection','system-prompt','llm','tools','agent','agent-loop','commands']){
  const p=r('@deepseek-ai/dsh-'+key)
  ctx.plugin(p.default??p,key==='session-persistence-jsonl'?{root:root+'/sessions'}:{})
 }
 await delay(60)
 let tracker
 ctx.inject(['agents'],scope=>{tracker=trackAgents(scope.agents)})
 await delay(10)
 t.after(tracker.stop)
 const id='session-'+randomUUID()
 const handle=await ctx.agents.create({sessionId:id,meta:{cwd:root},agentOptions:{maxTokens:100}})
 t.after(()=>handle.dispose())
 const other=await ctx.agents.create({sessionId:'session-'+randomUUID(),meta:{cwd:root},agentOptions:{maxTokens:100}})
 t.after(()=>other.dispose())
 ctx.commands.register({name:'example',description:'Test',handler:async()=>({kind:'success',text:'OK'})})
 await ctx.commands.execute(handle.agent,'/example',[],new AbortController().signal)
 assert(await handle.agent.ctx.sessions.flush(handle.agent.session))
 assert(tracker.forAgent(handle.agent))
 await handle.dispose()
 const resumed=await ctx.agents.resume({resumeSessionId:id})
 t.after(()=>resumed.dispose())
 await ctx.commands.execute(resumed.agent,'/example',[],new AbortController().signal)
 assert(await resumed.agent.ctx.sessions.flush(resumed.agent.session))
 const release=tracker.forAgent(resumed.agent)
 assert(release)
 const {tryLockExclusive:lock}=r('@deepseek-ai/node-addon-system/flock')
 const opts={root,id,lock,release,ask:mode=>mode==='range'?'0':mode==='confirm'}
 assert.equal(await deleteFlow({...opts,ask:mode=>mode==='range'?'0':false}),false)
 assert(ctx.agents.get(id))
 await assert.rejects(deleteFlow({...opts,ask:mode=>{
   if(mode==='range')return '0'
   resumed.agent.session.append('session/title',{title:'changed',source:'user'})
   return true
 }}))
 assert(ctx.agents.get(id))
 assert(await resumed.agent.ctx.sessions.flush(resumed.agent.session))
 assert(await deleteFlow(opts))
 assert.equal(ctx.agents.get(id),undefined)
 assert.equal(scan(root).some(a=>a.id===id),false)
 assert(ctx.agents.get(other.agent.id))
})

test('rc.4 executes the real delete command on an open writer with simulated confirmations',async t=>{
 const root=mkdtempSync(realpathSync(tmpdir())+'/delch-command-')
 const before=process.env.HOME
 process.env.HOME=root
 t.after(()=>{process.env.HOME=before;rmSync(root,{recursive:true})})
 assert.equal(r('node:os').homedir(),root)
 const cp=r('node:child_process'),original=cp.execFile
 const sync=r('node:module').syncBuiltinESMExports
 const steps=[]
 cp.execFile=(cmd,args,opts,cb)=>{
   assert.equal(cmd,'/usr/bin/osascript')
   steps.push(args[2])
   cb(null,{stdout:args[2]==='range'?'input:0':'ok'})
 }
 sync()
 t.after(()=>{cp.execFile=original;sync()})
 const ctx=new (r('@deepseek-ai/cordis').Context)()
 for(const key of ['session-persistence-jsonl','session-data-persisted','session-store','session-projection','system-prompt','llm','tools','agent','agent-loop','commands']){
   const p=r('@deepseek-ai/dsh-'+key)
   ctx.plugin(p.default??p,key==='session-persistence-jsonl'?{root:root+'/.dsh/sessions'}:{})
 }
 ctx.plugin(await import('./index.js'))
 await delay(80)
 const id='session-'+randomUUID()
 const handle=await ctx.agents.create({sessionId:id,meta:{cwd:root},agentOptions:{maxTokens:100}})
 t.after(()=>handle.dispose())
 const answer=await ctx.commands.execute(handle.agent,'/delch-delete',[],new AbortController().signal)
 assert.match(answer.result.text,/最终确认/)
 for(let i=0;i<100&&!steps.includes('notice');i++)await delay(20)
 assert.deepEqual(steps,['range','confirm','notice'])
 assert.equal(ctx.agents.get(id),undefined)
 assert.equal(scan(root+'/.dsh').length,0)
})
