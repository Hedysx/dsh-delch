import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {acquireWindows,semaphoreName,supportedOS} from './platform.js'
import {nativeDialog,windowsAsk} from './windows-dialog.js'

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
import {timedFlush} from './dialog.js'
test('Windows native prompt stays on top and requires explicit answers',async()=>{
  const saved=nativeDialog.show
  try{
    for(const [values,count,expected] of [[[2],1,false],[[0],0,false],[[1],0,{choice:'0',include:false}],
      [[1,2],2,false],[[1,6],2,{choice:'0',include:true}],[[1,7],2,{choice:'0',include:false}]]){
      let n=0
      nativeDialog.show=async(text,flags)=>{
        assert(text.includes('中文 & test'))
        assert.equal(flags&0x50000,0x50000)
        assert.equal(flags&0x300,n?0x200:0x100)
        return values[n++]
      }
      assert.deepEqual(await windowsAsk('confirm','中文 & test',count),expected)
      assert.equal(n,values.length)
    }
  }finally{if(saved)nativeDialog.show=saved;else delete nativeDialog.show}
})
test('timed out flush never continues deletion after late completion',async()=>{
  let done,continued=false
  const pending=new Promise(resolve=>{done=resolve})
  await assert.rejects(timedFlush(()=>pending,5).then(()=>{continued=true}),/保存超时/)
  done(true)
  await pending
  assert.equal(continued,false)
  assert.equal(await timedFlush(async()=>true),true)
})
import {windowsAnchor} from './platform.js'
import {win32} from 'node:path'
test('Windows resolves Electron ASAR, resources overrides and legacy installs',()=>{
  const base='C:\\Programs\\DeepSeek Harness',resources=win32.join(base,'resources')
  const proc={execPath:win32.join(base,'DeepSeek Harness.exe'),env:{}}
  for(const layout of ['app.asar','app','app.asar.unpacked']){
    const dir=win32.join(resources,layout)
    const anchor=win32.join(dir,'dsh','package.json')
    const exists=p=>[anchor,win32.join(dir,'package.json')].includes(p)
    assert.equal(windowsAnchor(proc,exists),anchor)
    assert.equal(windowsAnchor({...proc,execPath:'D:\\Node\\node.exe',resourcesPath:resources},exists),anchor)
    assert.equal(windowsAnchor({...proc,env:{DSH_DELCH_APP:base}},exists),anchor)
  }
  assert.throws(()=>windowsAnchor(proc,p=>p.endsWith('app.asar')),/不能读取/)
  assert.throws(()=>windowsAnchor(proc,()=>false),/找不到/)
})
