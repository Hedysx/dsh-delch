import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {updater} from './update.js'
const sha='a'.repeat(40)
function fixture(update='git',version='999.0.0'){
 const calls=[]
 const manager={
   listBundles:async()=>[{version:createRequire(import.meta.url)('./package.json').version,update}],
   updateBundle:async(...args)=>{calls.push(args);return {result:{application:'restart-required'}}}
 }
 const cmd=updater(()=>manager,async()=>({sha,version}))
 const agent={}
 return {calls,run:(rawInput='',who=agent)=>cmd({agent:who,rawInput,signal:new AbortController().signal})}
}
test('same agent, single confirmation and Harness pinned origin',async()=>{
 const {calls,run}=fixture()
 const code=(await run()).text.match(/delch-update ([a-f0-9]{12})/)[1]
 assert.equal((await run(code,{})).kind,'error')
 assert.equal(calls.length,0)
 assert.equal((await run(code)).kind,'success')
 assert.equal((await run(code)).kind,'error')
 assert.equal(calls.length,1)
 const r=createRequire('/Applications/DeepSeek Harness.app/Contents/Resources/app/dsh/package.json')
 const manager=r('@deepseek-ai/dsh-plugin-manager').default.prototype
 const options=calls[0][2]
 assert.equal(manager.planGitUpdate.call({registryFor:()=>undefined},'dsh-delch','github.com/Hedysx/dsh-delch#',options).spec,options.spec)
 assert.equal(manager.planGitUpdate.call({},'dsh-delch','github.com/other/repo#',options).code,'invalid-spec')
})
test('unpinned installation gets migration instructions only',async()=>{
 const {run,calls}=fixture(null)
 assert.match((await run()).text,/固定提交/)
 assert.equal((await run('yes')).kind,'error')
 assert.equal(calls.length,0)
})
test('no downgrade or arbitrary target',async()=>{
 const {run,calls}=fixture('git','0.1.0')
 assert.equal((await run()).kind,'error')
 assert.equal((await run('https://example.org')).kind,'error')
 assert.equal(calls.length,0)
})
test('npm update uses host registry and never queries GitHub',async()=>{
 const version=createRequire(import.meta.url)('./package.json').version
 let calls=[],github=0
 const manager={
   listBundles:async()=>[{version,update:'registry'}],
   listVersions:async()=>({status:'listed',installed:version,registry:'https://registry.npmmirror.com',versions:[
    {version:'3.0.0',bundle:true,tags:['latest'],incompatible:{}},
    {version:'2.0.0',bundle:true,tags:['latest']}]}),
   updateBundle:async(...args)=>{calls.push(args);return {result:{application:'applied'}}}
 }
 const cmd=updater(()=>manager,async()=>{github++;throw Error()})
 const run={agent:{},signal:new AbortController().signal,rawInput:''}
 const preview=await cmd(run)
 assert.equal(calls.length,0)
 const code=preview.text.match(/delch-update ([a-f0-9]{12})/)[1]
 await cmd({...run,rawInput:code})
 assert.deepEqual(calls,[['dsh-delch','2.0.0',{registry:'https://registry.npmmirror.com'}]])
 assert.equal(github,0)
})
