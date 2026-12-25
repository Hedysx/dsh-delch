import {join} from 'node:path'
import {windows,host,lockFor} from './platform.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,realpathSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import {scan} from './store.js'
import {trackAgents} from './lifecycle.js'
import {deleteFlow} from './delete-flow.js'
const r=host()
test('release one Harness writer without quitting the host',async t=>{
 const root=mkdtempSync(join(realpathSync.native(tmpdir()),'delch-live-'))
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
 const lock=lockFor(r)
 const opts={root,id,lock,release,ask:()=>({choice:'0',include:false})}
 assert.equal(await deleteFlow({...opts,ask:()=>false}),false)
 assert(ctx.agents.get(id))
 await assert.rejects(deleteFlow({...opts,ask:mode=>{

   resumed.agent.session.append('session/title',{title:'changed',source:'user'})
   return {choice:'0',include:false}
 }}))
 assert(ctx.agents.get(id))
 assert(await resumed.agent.ctx.sessions.flush(resumed.agent.session))
 assert(await deleteFlow(opts))
 assert.equal(ctx.agents.get(id),undefined)
 assert.equal(scan(root).some(a=>a.id===id),false)
 assert(ctx.agents.get(other.agent.id))
})

test('Harness executes the real delete command on an open writer with simulated confirmations',async t=>{
 const root=mkdtempSync(join(realpathSync.native(tmpdir()),'delch-command-'))
 const before=process.env[windows?'USERPROFILE':'HOME']
 process.env[windows?'USERPROFILE':'HOME']=root
 t.after(()=>{process.env[windows?'USERPROFILE':'HOME']=before;rmSync(root,{recursive:true})})
 assert.equal(r('node:os').homedir(),root)
 const cp=r('node:child_process'),original=cp.execFile
 const sync=r('node:module').syncBuiltinESMExports
 const steps=[]
 const version=r(join(process.cwd(),'package.json')).version
 cp.execFileSync('tar',['-xzf','dsh-delch-'+version+'.tgz','-C',root])
 const packed=file=>import(r('node:url').pathToFileURL(join(root,'package',file)))
 if(windows){
   const {nativeDialog}=await packed('windows-dialog.js')
   const platform=await packed('platform.js')
   // Exercise the desktop branch without relying on the CLI override.
   const override=process.env.DSH_DELCH_APP
   if(override&&!process.resourcesPath){
     process.resourcesPath=join(override,'resources')
     delete process.env.DSH_DELCH_APP
     t.after(()=>{delete process.resourcesPath;process.env.DSH_DELCH_APP=override})
   }
   assert.equal(platform.host()('../package.json').name,'@deepseek-ai/dsh-desktop')
   t.mock.method(nativeDialog,'show',async text=>{
     steps.push(text.startsWith('删除「')?'confirm':'notice')
     return 1
   })
 }
 cp.execFile=(cmd,args,opts,cb)=>{
   assert.equal(cmd,'/usr/bin/osascript')
   assert.match(args[1],/display alert msg/)
   assert.doesNotMatch(args[1],/default answer|with icon caution/)
   assert.doesNotMatch(args[3],/session-|轮次|共 .*轮/)
   steps.push(args[2])
   cb(null,{stdout:args[2]==='confirm'?'删除':'ok'})
 }
 sync()
 t.after(()=>{cp.execFile=original;sync()})
 const ctx=new (r('@deepseek-ai/cordis').Context)()
 for(const key of ['session-persistence-jsonl','session-data-persisted','session-store','session-projection','system-prompt','llm','tools','agent','agent-loop','commands']){
   const p=r('@deepseek-ai/dsh-'+key)
   ctx.plugin(p.default??p,key==='session-persistence-jsonl'?{root:root+'/.dsh/sessions'}:{})
 }
 ctx.plugin(await packed('index.js'))
 await delay(80)
 const id='session-'+randomUUID()
 const handle=await ctx.agents.create({sessionId:id,meta:{cwd:root},agentOptions:{maxTokens:100}})
 t.after(()=>handle.dispose())
 const answer=await ctx.commands.execute(handle.agent,'/delch-delete',[],new AbortController().signal)
 assert.match(answer.result.text,/确认/)
 for(let i=0;i<100&&(!steps.length||scan(r('node:path').join(root,'.dsh')).length);i++)await delay(20)
 assert.deepEqual(steps,['confirm'])
 assert.equal(ctx.agents.get(id),undefined)
 assert.equal(scan(r('node:path').join(root,'.dsh')).length,0)
})
