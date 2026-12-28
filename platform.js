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
export function windowsAnchor({resourcesPath,execPath,env},exists=existsSync){
  const {DSH_DELCH_APP,LOCALAPPDATA,ProgramFiles}=env
  const dirs=DSH_DELCH_APP?[win32.join(DSH_DELCH_APP,'resources')]:[
    resourcesPath,win32.join(win32.dirname(execPath),'resources'),
    LOCALAPPDATA&&win32.join(LOCALAPPDATA,'Programs','DeepSeek Harness','resources'),
    LOCALAPPDATA&&win32.join(LOCALAPPDATA,'DeepSeek Harness','resources'),
    ProgramFiles&&win32.join(ProgramFiles,'DeepSeek Harness','resources'),
    win32.join(win32.parse(execPath).root,'Programs','DeepSeek Harness','resources')]
  for(const dir of new Set(dirs)){
    if(!dir||!win32.isAbsolute(dir))continue
    for(const layout of ['app.asar','app','app.asar.unpacked']){
      const base=win32.join(dir,layout)
      const file=win32.join(base,'dsh','package.json')
      if(exists(file)&&exists(win32.join(base,'package.json')))return file
    }
    if(exists(win32.join(dir,'app.asar')))
      throw Error('找到 Harness 的 app.asar，但当前运行时不能读取其清单。请在桌面版插件内操作。')
  }
  throw Error('找不到 Harness，请将 DSH_DELCH_APP 设置为安装目录。')
}
const contents='/Applications/DeepSeek Harness.app/Contents'
const archive=contents+'/Resources/app.asar'
export function macNode(){
  return process.platform==='darwin'&&!process.versions.electron&&existsSync(archive)
    ?contents+'/MacOS/DeepSeek Harness':process.execPath
}
export function anchor(){
  if(windows)return windowsAnchor(process)
  return (existsSync(archive)?archive:contents+'/Resources/app')+'/dsh/package.json'
}
export function host(){
  const r=createRequire(anchor())
  if(windows){
    const desktop=r('../package.json'),runtime=r('./package.json')
    if(desktop.name!=='@deepseek-ai/dsh-desktop'||runtime.name!=='@deepseek-ai/dsh-desktop-runtime'||
      desktop.version!==runtime.version)throw Error('Harness 桌面版与运行时清单不匹配。')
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
  function tokenSid(kind){
    const buf=Buffer.alloc(256)
    if(!tokenInfo(-4,kind,buf,buf.length,Buffer.alloc(4)))throw Error('无法确认当前用户。')
    return buf
  }
  const user=tokenSid(1),ownerSid=tokenSid(4) // TokenUser, TokenOwner
  const matches=(buf,file)=>!!equal(koffi.decode(buf,'void *'),file)
  nativeDialog.init(koffi)
  api={
    create:fn('CreateSemaphoreW','intptr','void*','int','int','str16'),
    wait:fn('WaitForSingleObject','uint','intptr','uint'),
    release:fn('ReleaseSemaphore','int','intptr','int','void*'),
    close:fn('CloseHandle','int','intptr'),
    trusted(path,managed){
      if(!/^[a-z]:\\/i.test(path)||path.slice(2).includes(':'))return false
      for(let p=path;;p=dirname(p)){
        if(attributes(win32.toNamespacedPath(p))&0x400)return false
        if(dirname(p)===p)break
      }
      // An elevated account may create files owned by its default group.
      // Never extend that exception to workspace deliverables.
      const rel=win32.relative(homedir(),path)
      const local=rel&&!win32.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..\\')
      return withOwner(path,file=>matches(user,file)||!!(managed&&local&&matches(ownerSid,file)))
    }
  }
}
export function trustedWindows(path,managed){return api.trusted(path,managed)}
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
