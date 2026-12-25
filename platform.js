import {createRequire} from 'node:module'
import {existsSync} from 'node:fs'
import {dirname,join,win32} from 'node:path'
import {homedir,release} from 'node:os'
import {createHash} from 'node:crypto'

export const windows=process.platform==='win32'
export const dataRoot=()=>join(homedir(),'.dsh')
export function supportedOS(platform=process.platform,version=release()){
  if(platform==='darwin')return process.getuid?.()!==0
  const [major,,build]=version.split('.').map(Number)
  return platform==='win32'&&(major>10||major===10&&build>=22000)
}
export function anchor(){
  if(!windows)return '/Applications/DeepSeek Harness.app/Contents/Resources/app/dsh/package.json'
  const {DSH_DELCH_APP,LOCALAPPDATA,ProgramFiles}=process.env
  const dirs=DSH_DELCH_APP?[DSH_DELCH_APP]:[
    dirname(process.execPath),process.resourcesPath&&dirname(process.resourcesPath),
    LOCALAPPDATA&&join(LOCALAPPDATA,'Programs','DeepSeek Harness'),
    LOCALAPPDATA&&join(LOCALAPPDATA,'DeepSeek Harness'),
    ProgramFiles&&join(ProgramFiles,'DeepSeek Harness')]
  for(const dir of dirs){
    if(!dir||!win32.isAbsolute(dir))continue
    const file=join(dir,'resources','app','dsh','package.json')
    if(existsSync(file))return file
  }
  throw Error('找不到 Harness，请将 DSH_DELCH_APP 设置为安装目录。')
}
export function host(){
  const r=createRequire(anchor())
  if(windows){
    const backend=createRequire(r.resolve('@deepseek-ai/dsh-session-persistence-jsonl'))
    initWindows(backend('koffi'))
  }
  return r
}
export function lockFor(r){
  return windows?acquireWindows:r('@deepseek-ai/node-addon-system/flock').tryLockExclusive
}
export function semaphoreName(path){
  return 'Local\\dsh-session-lock-'+createHash('sha256').update(win32.resolve(path).toLowerCase()).digest('hex')
}

import {nativeDialog} from './windows-dialog.js'
let api
export function initWindows(koffi){
  if(api)return
  const kernel=koffi.load('kernel32.dll'),security=koffi.load('advapi32.dll')
  const fn=(name,result,...args)=>kernel.func('__stdcall',name,result,args)
  const owner=security.func('__stdcall','GetNamedSecurityInfoW','uint',
    ['str16','int','uint','_Out_ void **','void*','void*','void*','_Out_ void **'])
  const equal=security.func('__stdcall','EqualSid','int',['void*','void*'])
  const free=fn('LocalFree','void*','void*')
  const attributes=fn('GetFileAttributesW','uint','str16')
  function withOwner(path,action){
    const sid=[null],descriptor=[null]
    if(owner(win32.toNamespacedPath(path),1,1,sid,null,null,null,descriptor)!==0)
      throw Error('无法确认文件归属。')
    try{return action(sid[0])}finally{free(descriptor[0])}
  }
  // GetCurrentProcessToken() is the documented pseudo-handle -4.
  const tokenInfo=security.func('__stdcall','GetTokenInformation','int',
    ['intptr','int','void*','uint','void*'])
  const user=Buffer.alloc(256)
  if(!tokenInfo(-4,1,user,user.length,Buffer.alloc(4)))throw Error('无法确认当前用户。')
  nativeDialog.init(koffi)
  api={
    create:fn('CreateSemaphoreW','intptr','void*','int','int','str16'),
    wait:fn('WaitForSingleObject','uint','intptr','uint'),
    release:fn('ReleaseSemaphore','int','intptr','int','void*'),
    close:fn('CloseHandle','int','intptr'),
    trusted(path){
      if(!/^[a-z]:\\/i.test(path)||path.slice(2).includes(':'))return false
      for(let p=path;;p=dirname(p)){
        if(attributes(win32.toNamespacedPath(p))&0x400)return false
        if(dirname(p)===p)break
      }
      return withOwner(path,file=>!!equal(koffi.decode(user,'void *'),file))
    }
  }
}
export function trustedWindows(path){return api.trusted(path)}
// Match the host's Local semaphore, including its case folding and zero timeout.
export function acquireWindows(path,native=api){
  const handle=native.create(null,1,1,semaphoreName(path))
  if(!handle)throw Error('无法创建会话锁。')
  const status=native.wait(handle,0)
  if(status!==0){
    native.close(handle)
    throw Object.assign(Error('无法获取会话锁。'),{code:status===258?'EBUSY':'EIO'})
  }
  return ()=>{
    const released=native.release(handle,1,null)
    if(!native.close(handle)||!released)throw Error('无法释放会话锁。')
  }
}
