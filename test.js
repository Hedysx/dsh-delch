import test from 'node:test'
import * as cp from 'node:child_process'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import {tmpdir} from 'node:os'
import {randomUUID} from 'node:crypto'
import {windows,host,lockFor,initWindows,acquireWindows} from './platform.js'
import {join} from 'node:path'
import {withLock} from './store.js'
import {zstdCompressSync} from 'node:zlib'
import {plan,scan,commit,supportsHarness} from './store.js'
import {apply} from './index.js'
const standalone=windows&&process.env.DELCH_CI==='1'
const require=standalone?null:host()
if(standalone)initWindows((await import('koffi')).default)
const tryLockExclusive=standalone?acquireWindows:lockFor(require)
test('allow only verified Harness versions for deletion',()=>{
 for(const version of ['0.3.0-rc.4','0.3.0-rc.5','0.4.0-rc.1'])assert.equal(supportsHarness(version),true)
 for(const version of ['0.3.0-rc.3','0.3.0-rc.6','0.3.0-rc.50','0.3.0','0.4.0-rc.2','0.4.0-rc.10','0.4.0',undefined])assert.equal(supportsHarness(version),false)
})
function fixture(t){
 const root=fs.mkdtempSync(join(fs.realpathSync.native(tmpdir()),'delch-'))
 t.after(()=>fs.rmSync(root,{recursive:true}))
 const hash='a'.repeat(64),obj=join(root,'attachments/v1/objects/aa',hash)
 fs.mkdirSync(root+'/attachments/v1/objects/aa',{recursive:true})
 fs.writeFileSync(obj,'sample')
 function add(){
 const id='session-'+randomUUID(),dir=root+'/sessions/project/'+id
 fs.mkdirSync(dir,{recursive:true})
 if(!windows)fs.writeFileSync(dir+'/session.lock','')
 const rows=[{type:'session',version:4,id,cwd:root},...['permission/preset','turn/start','turn/end','agent/inbox/spliced','turn/start','user/message','turn/end'].map((type,seq)=>({type,seq,data:seq===5?{attachmentId:'sha256:'+hash}:{}}))]
 fs.writeFileSync(dir+'/session.v4.jsonl.zstd',zstdCompressSync(rows.map(x=>JSON.stringify(x)).join('\n')+'\n'))
 }
 add()
 return {root,obj,add}
}
test('truncate and reopen',async t=>{
 const {root,obj}=fixture(t),all=scan(root)
 await commit(plan(all,all[0],2),new Set([obj]),tryLockExclusive)
 assert.equal(scan(root)[0].rows.at(-1).type,'turn/end')
 assert.equal(scan(root)[0].starts.length,1)
 assert(!fs.existsSync(obj))
})
test('shared object survives',async t=>{
 const {root,obj,add}=fixture(t);add()
 const all=scan(root)
 await commit(plan(all,all[0],0),new Set([obj]),tryLockExclusive)
 assert.equal(scan(root).length,1)
 assert(fs.existsSync(obj))
})
test('locked session and stale preview',async t=>{
 const {root}=fixture(t),all=scan(root),a=all[0],p=plan(all,a,0)
 await withLock(a,tryLockExclusive,()=>assert.rejects(commit(p,new Set(),tryLockExclusive)))
 if(windows)fs.appendFileSync(a.path,'x')
 else fs.chmodSync(a.path,0o400)
 await assert.rejects(commit(p,new Set(),tryLockExclusive))
 assert(fs.existsSync(a.path))
})
test('link rejected',t=>{
 const {root,obj}=fixture(t)
 fs.unlinkSync(obj)
 if(windows){
   fs.linkSync(scan(root)[0].path,obj)
   assert.throws(()=>scan(root),/文件归属/)
   return
 }
 fs.symlinkSync(scan(root)[0].path,obj)
 const all=scan(root)
 assert.throws(()=>plan(all,all[0],0))
})
test('command has no write action',async()=>{
 let cmd
 apply({effect:f=>[...f()],commands:{register:c=>cmd=c}})
 assert.equal((await cmd.handler({rawInput:'delete'})).kind,'success')
})

import {deleteFlow} from './delete-flow.js'
import {requestDelete} from './launch.js'
function flow(root,ask){
 return deleteFlow({root,id:scan(root)[0].id,lock:tryLockExclusive,ask,validate:()=>{}})
}
test('menu removes only confirmed session and selected attachment',async t=>{
 const {root,obj}=fixture(t)
 const prompts=[]
 assert(await flow(root,(mode)=>{prompts.push(mode);return {choice:'0',include:true}}))
 assert.deepEqual(prompts,['confirm'])
 assert.equal(scan(root).length,0)
 assert.equal(fs.existsSync(obj),false)
})
test('menu cancellation leaves session and attachment intact',async t=>{
 const {root,obj}=fixture(t)
 const before=scan(root)[0].stamp
 assert.equal(await flow(root,()=>false),false)
 assert.equal(scan(root)[0].stamp,before)
 assert(fs.existsSync(obj))
})
test('menu removes second turn only, retains attachment by default',async t=>{
 const {root,obj}=fixture(t)
 await flow(root,()=>({choice:'2',include:false}))
 assert.equal(scan(root)[0].starts.length,1)
 assert(fs.existsSync(obj))
})
test('busy session must unlock and be confirmed again',async t=>{
 const {root}=fixture(t)
 await withLock(scan(root)[0],tryLockExclusive,async()=>{
  await assert.rejects(flow(root,mode=>mode==='busy'),/占用/)
  assert.equal(scan(root).length,1)
 })
})
test('menu rejects invalid input and launch paths',async t=>{
 const {root}=fixture(t)
 await assert.rejects(flow(root,()=>({choice:'',include:false})));assert.equal(scan(root).length,1)
 assert.equal((await requestDelete({rawInput:'../other'})).kind,'error')
})
test('sidebar menu routes to the clicked session without accepting paths',async()=>{
 let plugin,opened=true,call,available=true,open=true,held=false,reply
 const alerts=[]
 let executions=0
 const id='session-'+randomUUID()
 const slots={}
 globalThis.window={__ModuleLoader__:{load:m=>{plugin=m.factory(()=>({createElement:(tag,props,...children)=>({tag,props,text:children.at(-1)})}))}}}
 try{
   window.alert=msg=>alerts.push(msg)
   await import('./client.js')
   plugin.apply({
     effect:f=>[...f()],slots:{inject:(name,f)=>f(),register:(o,c)=>{slots[o.name]=c}},
     sessions:{using:async(target,opts,fn)=>{
       assert.equal(target,id)
       assert.equal(opts.source,'workspaceOperation')
       held=true
       try{return await fn({binding:{session:{getSnapshot:()=>open?{openState:'open'}:
         {openState:'error',openError:{code:'closed',message:'unavailable'}}}}})}
       finally{held=false}
     }},
     remote:{session:{list:async()=>({ok:true,value:{items:[{sessionId:id,agentAvailable:available}]}})},
       commands:{execute:async(...args)=>{assert(held);executions++;call=args;return reply??{ok:true,value:{result:{kind:'success'}}}}}}
   })
   for(const name of ['plugins.detail.actions','plugins.detail.badge']){
     const render=(update,pkgName='dsh-delch')=>slots[name]({subject:{pkg:{name:pkgName,update}}})
     assert.equal(render('registry'),null)
     assert.equal(render(undefined),null)
     assert.equal(render('git','other'),null)
     assert.ok(render('git'))
   }
   assert.ok(slots['sidebar.panellist'])
   const item=slots['sidebar.workspaces.session.menu.item']({sessionId:id,displayTitle:'Greeting',useMenuOpenState:()=>[true,v=>opened=v]})
   assert.equal(item.text,'删除对话')
   const currentTarget={style:{}}
   item.props.onMouseEnter({currentTarget})
   assert.match(currentTarget.style.backgroundColor,/rgba/)
   item.props.onMouseLeave({currentTarget})
   assert.equal(currentTarget.style.backgroundColor,'transparent')
   await item.props.onClick()
   assert.equal(opened,false)
   assert.deepEqual(call,[id,'/delch-delete',[]])
   available=false
   await item.props.onClick()
   assert.equal(executions,2)
   assert.equal(alerts.length,0)
   open=false
   await item.props.onClick()
   assert.match(alerts.pop(),/打开目标会话失败.*closed/)
   assert.equal(executions,2)
   open=true
   reply={ok:true}
   await item.props.onClick()
   assert.match(alerts.pop(),/命令未注册/)
   reply={ok:false,error:{code:'denied',message:'permission'}}
   await item.props.onClick()
   assert.match(alerts.pop(),/denied/)
   reply={ok:true,value:{result:{kind:'error',text:'已有清理窗口'}}}
   await item.props.onClick()
   assert.match(alerts.pop(),/已有清理窗口/)
   assert.equal(executions,5)
   assert(!held)
   assert.equal((await requestDelete({agent:{session:{id}},rawInput:' session-'+randomUUID()})).kind,'error')
 }finally{delete globalThis.window}
})
test('packaged macOS helper removes a synthetic session with simulated dialog answers',{skip:windows},async t=>{
 const {root}=fixture(t)
 const home=root+'/home'
 fs.mkdirSync(home)
 fs.renameSync(root+'/sessions',root+'/tmp-sessions')
 fs.mkdirSync(home+'/.dsh')
 fs.renameSync(root+'/tmp-sessions',home+'/.dsh/sessions')
 const dir=root+'/package'
 const {execFileSync}=await import('node:child_process')
 const version=require(process.cwd()+'/package.json').version
 execFileSync('tar',['-xzf','dsh-delch-'+version+'.tgz','-C',root])
 fs.writeFileSync(root+'/mock.cjs',`
const cp=require('node:child_process'),fs=require('node:fs')
const util=require('node:util')
cp.execFile=(cmd,args,opts,cb)=>{
 if(cmd!=='/usr/bin/osascript')throw Error('unexpected')
 fs.appendFileSync(process.env.HOME+'/steps',args[2]+' ')
 cb(null,{stdout:args[2]==='confirm'?'删除':'ok'})
}
require('node:module').syncBuiltinESMExports()`)
 const target=scan(home+'/.dsh')[0]
 execFileSync(process.execPath,['--require',root+'/mock.cjs',dir+'/delete-helper.js',target.id],{env:{ELECTRON_RUN_AS_NODE:'1',HOME:home,PATH:'/usr/bin:/bin'},timeout:5000})
 assert.equal(fs.readFileSync(home+'/steps','utf8'),'confirm ')
 assert.equal(scan(home+'/.dsh').length,0)
})
test('deliverables stay within workspace and exclude hidden paths and data',t=>{
 const {root}=fixture(t)
 const a=scan(root)[0]
 const cwd=join(root,'项目 A')
 const work=join(cwd,'work')
 fs.mkdirSync(work,{recursive:true})
 const paths=['result.txt','.hidden','../other.txt','../../sessions/project/'+a.id+'/session.v4.jsonl.zstd']
 for(const path of paths.slice(0,3))fs.writeFileSync(join(work,path),'sample')
 a.h.cwd=work
 a.rows.push({type:'deliverables/presented',data:{files:paths.map(path=>({path}))}})
 a.root=join(root,'sessions')
 if(windows){
   // Set owner only on synthetic test files, never on user data.

   const owner=cp.execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',`
     $ErrorActionPreference='Stop'
     $id=[Security.Principal.WindowsIdentity]::GetCurrent()
     $acl=Get-Acl -LiteralPath $env:DELCH_TEST_FILE
     if($acl.GetOwner([Security.Principal.SecurityIdentifier]).Equals($id.User)){'user'}else{'group'}
   `],{env:{...process.env,DELCH_TEST_FILE:join(work,'result.txt')},encoding:'utf8'}).trim()
   if(owner==='group'){
     assert.deepEqual(plan([a],a,0).files,[])
     cp.execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',`
       $ErrorActionPreference='Stop'
       $acl=Get-Acl -LiteralPath $env:DELCH_TEST_FILE
       $acl.SetOwner([Security.Principal.WindowsIdentity]::GetCurrent().User)
       Set-Acl -LiteralPath $env:DELCH_TEST_FILE -AclObject $acl
     `],{env:{...process.env,DELCH_TEST_FILE:join(work,'result.txt')}})
   }
 }
 const candidates=plan([a],a,0)
 assert.deepEqual(candidates.files.map(f=>f.path),[join(work,'result.txt')])
})
