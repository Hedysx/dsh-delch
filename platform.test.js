import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {acquireWindows,semaphoreName,supportedOS} from './platform.js'
import {windowsAsk} from './windows-dialog.js'

test('Windows 11 build floor',()=>{
  assert(!supportedOS('win32','10.0.19045'))
  assert(supportedOS('win32','10.0.22000'))
  assert(supportedOS('win32','10.0.26100'))
  assert(!supportedOS('linux','11.0.22000'))
})
test('Windows lease follows Harness path and closes handles on timeout or failure',()=>{
  const path='C:/用户/Test Folder/Sessions/session.lock'
  const expected='Local\\dsh-session-lock-'+createHash('sha256').update('c:\\用户\\test folder\\sessions\\session.lock').digest('hex')
  assert.equal(semaphoreName(path),expected)
  for(const status of [258,0xffffffff,0]){
    const calls=[]
    const native={
      create(...args){assert.deepEqual(args,[null,1,1,expected]);return 7},
      wait(h,timeout){assert.deepEqual([h,timeout],[7,0]);return status},
      close(h){calls.push(['close',h]);return 1},
      release(h){calls.push(['release',h]);return 1}
    }
    if(status)assert.throws(()=>acquireWindows(path,native),{code:status===258?'EBUSY':'EIO'})
    else acquireWindows(path,native)()
    assert.deepEqual(calls,status?[['close',7]]:[['release',7],['close',7]])
  }
})
test('Windows confirmation defaults to cancel and passes titles as data',async t=>{
  if(!process.env.SystemRoot){
    process.env.SystemRoot='C:/Windows'
    t.after(()=>{delete process.env.SystemRoot})
  }
  const title='中文 $(message) & "test"'
  for(const [stdout,count,expected] of [['Cancel',1,false],['unexpected',1,false],['Yes',0,false],
    ['OK',1,{choice:'0',include:false}],['Yes',1,{choice:'0',include:true}]]){
    const result=await windowsAsk(async(exe,args,opts)=>{
      assert.equal(opts.env.DELCH_MESSAGE,title)
      const script=Buffer.from(args.at(-1),'base64').toString('utf16le')
      assert(!script.includes(title))
      assert(script.includes('$form.AcceptButton=$cancel'))
      return {stdout}
    },'confirm',title,count)
    assert.deepEqual(result,expected)
  }
})
