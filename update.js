import {randomBytes} from 'node:crypto'
import {createRequire} from 'node:module'

const current=createRequire(import.meta.url)('./package.json').version
const repo='Hedysx/dsh-delch'
const base='https://api.github.com/repos/'+repo
const success=text=>({kind:'success',text})
const error=text=>({kind:'error',text})
const valid=v=>typeof v==='string' && /^(0|[1-9]\d{0,8})(\.(0|[1-9]\d{0,8})){2}$/.test(v)

async function json(url,signal){
  const response=await fetch(url,{signal,redirect:'error',headers:{Accept:'application/vnd.github+json'}})
  if(!response.ok)throw Error('GitHub unavailable')
  return response.json()
}

export async function latest(signal){
  const {sha}=await json(base+'/commits/main',signal)
  if(!/^[0-9a-f]{40}$/.test(sha))throw Error('Invalid commit')
  const file=await json(base+'/contents/package.json?ref='+sha,signal)
  if(file.encoding!=='base64'||file.size>65536)throw Error('Invalid manifest')
  const p=JSON.parse(Buffer.from(file.content,'base64').toString())
  if(p.name!=='dsh-delch'||!valid(p.version)||p.dsh?.bundle?.patch!=='./cordis.patch.yml')throw Error('Invalid bundle')
  return {version:p.version,sha}
}

export function updater(getManager,lookup=latest){
  const pending=new WeakMap()
  let busy=false
  return async ({agent,rawInput,signal})=>{
    const input=rawInput.trim()
    if(busy)return error('正在更新，请勿重复操作。')
    if(input){
      const target=pending.get(agent)
      pending.delete(agent)
      if(!target||input!==target.code||Date.now()>target.until||signal.aborted)
        return error('确认码无效或过期，请重新执行 /delch-update。')
      busy=true
      try{
        const {result}=await getManager().updateBundle('dsh-delch',target.version,target.options)
        if(!result.error && ['applied','restart-required'].includes(result.application))
          return success('已安装 '+target.version+'，请重启 Harness 后核对版本。独立 CLI 需另行更新。')
        return error('更新未完成，请在插件管理器检查安装状态。')
      }catch{return error('更新结果未知，请在插件管理器核对版本。')}
      finally{busy=false}
    }
    pending.delete(agent)
    try{
      const manager=getManager()
      const [pkg]=manager?await manager.listBundles({names:['dsh-delch']}):[]
      const code=randomBytes(6).toString('hex')
      if(pkg?.update==='registry'){
        const list=await manager.listVersions('dsh-delch',{})
        if(list.status!=='listed'||list.installed!==current||pkg.version!==current)
          return error('无法核对 npm 版本，请在插件管理器刷新。')
        const next=list.versions.find(x=>x.bundle&&!x.incompatible&&!x.prerelease&&!x.deprecated&&x.tags.includes('latest'))
        if(!next)return success('当前 '+current+'，npm 暂无可用更新。')
        pending.set(agent,{code,version:next.version,options:{registry:list.registry},until:Date.now()+120000})
        return success('通过 npm 将 '+current+' 更新至 '+next.version+'。确认后两分钟内在本会话输入 /delch-update '+code+' 。')
      }
      const {version,sha}=await lookup(AbortSignal.any([signal,AbortSignal.timeout(15000)]))
      const spec='https://github.com/'+repo+'.git#'+sha
      const newer=version.split('.').map((n,i)=>Number(n)-Number(current.split('.')[i])).find(n=>n!==0)>0
      if(version===current && pkg?.update==='git')return success('当前 '+current+'，未发现更高版本。')
      if(!newer && version!==current)return error('远端版本低于当前版本，已停止。')
      if(pkg?.update!=='git'||pkg.version!==current)
        return success('当前 '+current+'，远端 '+version+'。请通过插件管理器使用固定提交地址安装并启用：\n'+spec)
      pending.set(agent,{code,options:{spec},version,until:Date.now()+120000})
      return success('将从 '+current+' 更新至 '+version+'。请核对代码来源 https://github.com/'+repo+'/commit/'+sha+' 。确认后两分钟内在本会话输入 /delch-update '+code+' 。仅更新插件，不更新独立 CLI。')
    }catch{return error('检查失败，请检查安装源连接并重试。')}
  }
}
