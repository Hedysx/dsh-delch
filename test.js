import test from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import {tmpdir} from 'node:os'
import {randomUUID} from 'node:crypto'
import {createRequire} from 'node:module'
import {zstdCompressSync} from 'node:zlib'
import {plan,scan,commit} from './store.js'
import {apply} from './index.js'
const require=createRequire('/Applications/DeepSeek Harness.app/Contents/Resources/app/dsh/package.json')
const {tryLockExclusive}=require('@deepseek-ai/node-addon-system/flock')
function fixture(t){
 const root=fs.mkdtempSync(fs.realpathSync(tmpdir())+'/delch-')
 t.after(()=>fs.rmSync(root,{recursive:true}))
 const hash='a'.repeat(64),obj=root+'/attachments/v1/objects/aa/'+hash
 fs.mkdirSync(root+'/attachments/v1/objects/aa',{recursive:true})
 fs.writeFileSync(obj,'sample')
 function add(){
 const id='session-'+randomUUID(),dir=root+'/sessions/project/'+id
 fs.mkdirSync(dir,{recursive:true})
 fs.writeFileSync(dir+'/session.lock','')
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
 const fd=fs.openSync(a.lock,'r+')
 try{await tryLockExclusive(fd);await assert.rejects(commit(p,new Set(),tryLockExclusive))}finally{fs.closeSync(fd)}
 fs.chmodSync(a.path,0o400)
 await assert.rejects(commit(p,new Set(),tryLockExclusive))
 assert(fs.existsSync(a.path))
})
test('link rejected',t=>{
 const {root,obj}=fixture(t)
 fs.unlinkSync(obj);fs.symlinkSync(scan(root)[0].path,obj)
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
 assert(await flow(root,(mode)=>{prompts.push(mode);return mode==='range'?'0':true}))
 assert.deepEqual(prompts,['range','attachment','confirm'])
 assert.equal(scan(root).length,0)
 assert.equal(fs.existsSync(obj),false)
})
test('menu cancellation leaves session and attachment intact',async t=>{
 const {root,obj}=fixture(t)
 const before=scan(root)[0].stamp
 assert.equal(await flow(root,mode=>mode==='range'?'0':mode!=='confirm'),false)
 assert.equal(scan(root)[0].stamp,before)
 assert(fs.existsSync(obj))
})
test('menu removes second turn only, retains attachment by default',async t=>{
 const {root,obj}=fixture(t)
 await flow(root,mode=>mode==='range'?'2':mode==='confirm')
 assert.equal(scan(root)[0].starts.length,1)
 assert(fs.existsSync(obj))
})
test('busy session must unlock and be confirmed again',async t=>{
 const {root}=fixture(t)
 const fd=fs.openSync(scan(root)[0].lock,'r+')
 await tryLockExclusive(fd)
 try{
  await assert.rejects(flow(root,mode=>mode==='busy'),/占用/)
  assert.equal(scan(root).length,1)
 }finally{fs.closeSync(fd)}
})
test('menu rejects invalid input and launch paths',async t=>{
 const {root}=fixture(t)
 await assert.rejects(flow(root,()=>''));assert.equal(scan(root).length,1)
 assert.equal((await requestDelete({rawInput:'../other'})).kind,'error')
})
test('sidebar menu routes to the clicked session without accepting paths',async()=>{
 let plugin,opened=true,call
 const id='session-'+randomUUID()
 const slots={}
 globalThis.window={__ModuleLoader__:{load:m=>{plugin=m.factory(()=>({createElement:(tag,props,text)=>({tag,props,text})}))}}}
 try{
   await import('./client.js')
   plugin.apply({
     effect:f=>[...f()],slots:{inject:(name,f)=>f(),register:(o,c)=>{slots[o.name]=c}},
     remote:{session:{list:async()=>({ok:true,value:{items:[{sessionId:id,agentAvailable:true}]}})},
       commands:{execute:async(...args)=>{call=args;return {ok:true,value:{result:{kind:'success'}}}}}}
   })
   const item=slots['sidebar.workspaces.session.menu.item']({sessionId:id,displayTitle:'Greeting',useMenuOpenState:()=>[true,v=>opened=v]})
   assert.equal(item.text,'删除对话')
   let prompt
   window.confirm=text=>{prompt=text;return false}
   await item.props.onClick()
   assert.equal(opened,false)
   assert.equal(call,undefined)
   assert(prompt.includes('Greeting')&&prompt.includes(id)&&prompt.includes('无法恢复'))
   window.confirm=()=>true
   await item.props.onClick()
   assert.deepEqual(call,[id,'/delch-delete',[]])
   assert.equal((await requestDelete({agent:{session:{id}},rawInput:' session-'+randomUUID()})).kind,'error')
 }finally{delete globalThis.window}
})
test('packaged macOS helper removes a synthetic session with simulated dialog answers',async t=>{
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
 cb(null,{stdout:args[2]==='range'?'input:0':'ok'})
}
require('node:module').syncBuiltinESMExports()`)
 const target=scan(home+'/.dsh')[0]
 execFileSync(process.execPath,['--require',root+'/mock.cjs',dir+'/delete-helper.js',target.id],{env:{HOME:home,PATH:'/usr/bin:/bin'},timeout:5000})
 assert.equal(fs.readFileSync(home+'/steps','utf8'),'range confirm notice ')
 assert.equal(scan(home+'/.dsh').length,0)
})
