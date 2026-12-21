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
 apply({effect:f=>f().next(),commands:{register:c=>cmd=c}})
 assert.equal((await cmd.handler({rawInput:'delete'})).kind,'success')
})
