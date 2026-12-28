import * as fs from 'node:fs'
import {join,resolve,dirname,basename,isAbsolute,relative,sep} from 'node:path'
import {zstdCompressSync,zstdDecompressSync,constants} from 'node:zlib'
import {randomUUID} from 'node:crypto'

import {windows,trustedWindows} from './platform.js'
export function inside(root,path){
  const rel=relative(root,path)
  return !!rel&&!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep)
}
const log = 'session.v4.jsonl.zstd'
export const supportsHarness=version=>version==='0.3.0-rc.4'||version==='0.3.0-rc.5'||version==='0.4.0-rc.1'

export function check(ok) {
  if (!ok) throw Error('格式、文件归属或状态异常，已停止。')
}
function inspect(path, directory=false,managed=true) {
  const s=fs.lstatSync(path,{bigint:true})
  const real=fs.realpathSync.native(path)
  check(directory?s.isDirectory():s.isFile()&&s.nlink===1n)
  if(windows)check(real.toLowerCase()===path.toLowerCase()&&trustedWindows(path,managed))
  else check(real===path&&s.uid===BigInt(process.getuid())&&(!directory||!(s.mode&18n)))
  return [s.dev,s.ino,s.size,s.ctimeNs].join('/')
}
export function scan(root) {
  inspect(root,true)
  const all=[]
  const sessions=join(root,'sessions')
  inspect(sessions,true)
  for(const project of fs.readdirSync(sessions)){
    if(project==='.DS_Store')continue
    const base=join(sessions,project)
    inspect(base,true)
    for(const id of fs.readdirSync(base)){
      if(id==='.DS_Store')continue
      check(/^(session-)?[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id))
      const dir=join(base,id), path=join(dir,log), lock=join(dir,'session.lock')
      inspect(dir,true)
      check(fs.readdirSync(dir).length===(windows?1:2))
      if(!windows)inspect(lock)
      const stamp=inspect(path)
      check(fs.statSync(path).size<128*1024**2)
      const raw=new TextDecoder('utf8',{fatal:true}).decode(zstdDecompressSync(fs.readFileSync(path),{maxOutputLength:256*1024**2}))
      check(raw.endsWith('\n'))
      const lines=raw.slice(0,-1).split('\n'), rows=lines.map(x=>JSON.parse(x)), h=rows[0]
      check(h.type==='session' && h.version===4 && h.id===id && isAbsolute(h.cwd) && !all.some(a=>a.id===id))
      const starts=[]
      rows.slice(1).forEach((r,i)=>{
        check(r.seq===i)
        if(r.type==='turn/start')starts.push(i+1)
      })
      all.push({root,id,dir,path,stamp,lock,lines,rows,h,starts,raw})
    }
  }
  return all
}
function frame(lines){
  return zstdCompressSync(lines.join('\n')+'\n',{params:{[constants.ZSTD_c_checksumFlag]:1}})
}
export function plan(all,a,n){
  check(all.includes(a) && Number.isInteger(n) && n>=0 && n<=a.starts.length)
  let cut=0
  if(n){
    check(!a.h.isSeeded && !a.h.origin)
    cut=a.starts[n-1]
    while(a.rows[cut-1]?.type==='agent/inbox/spliced')cut--
    check(n===1 ? !a.rows.slice(1,cut).some(r=>/message|inbox|title/.test(r.type)) : a.rows[cut-1].type==='turn/end')
  }
  const kept=a.lines.slice(0,cut)
  const others=all.filter(b=>b!==a).map(b=>b.raw)
  check(!others.some(s=>s.includes(a.id)))
  const remaining=[...others,kept.join('\n')]
  const files=new Map()
  function add(path,optional,managed=true){
    if(!fs.lstatSync(path,{throwIfNoEntry:false}))return
    files.set(path,{path,optional,managed,stamp:inspect(path,false,managed)})
  }
  add(join(a.root,'storages/session_projcache/sessions',a.id+'.json'),false)
  const removed=a.lines.slice(cut).join('\n')
  for(const [,hash] of removed.matchAll(/"attachmentId"\s*:\s*"sha256:([a-f0-9]{64})"/g)){
    if(!remaining.some(s=>s.includes(hash)))
      add(join(a.root,'attachments/v1/objects',hash.slice(0,2),hash),true)
  }
  for(const r of a.rows.slice(cut)){
    if(r.type!=='deliverables/presented')continue
    for(const f of r.data.files){
      const p=resolve(a.h.cwd,f.path)
      if((windows&&(!/^[a-z]:[\\/]/i.test(a.h.cwd)||/[\p{Cc}\p{Cf}]/u.test(p))) || !inside(a.h.cwd,p) || p.split(sep).some(x=>x.startsWith('.')) || inside(a.root,p) ||
        remaining.some(s=>windows?s.toLowerCase().includes(basename(p).toLowerCase()):s.includes(JSON.stringify(basename(p)).slice(1,-1))))continue
      try { add(p,true,false) } catch { /* inaccessible or linked files are never candidates */ }
    }
  }
  return {a,cut,files:[...files.values()],kept}
}
export async function withLock(a,tryLockExclusive,action){
  if(windows){
    const release=await tryLockExclusive(a.lock)
    try{return await action()}finally{release()}
  }
  inspect(a.lock)
  const fd=fs.openSync(a.lock,fs.constants.O_RDWR|fs.constants.O_NOFOLLOW)
  try{
    await tryLockExclusive(fd)
    check(fs.fstatSync(fd).ino===fs.lstatSync(a.lock).ino)
    return await action()
  }finally{fs.closeSync(fd)}
}
export async function commit(p,selected,tryLockExclusive){
  const {a,cut,kept,files}=p
  return withLock(a,tryLockExclusive,async()=>{
    const all=scan(a.root), current=all.find(b=>b.id===a.id)
    check(current?.stamp===a.stamp && current.path===a.path)
    const fresh=plan(all,current,cut?a.starts.findIndex(i=>i>=cut)+1:0)
    check(JSON.stringify(files)===JSON.stringify(fresh.files) && cut===fresh.cut)
    if(cut){
      const data=Buffer.concat([frame(kept.slice(0,1)),frame(kept.slice(1))])
      check(zstdDecompressSync(data).toString()===kept.join('\n')+'\n')
      const tmp=join(dirname(a.path),randomUUID()+'.tmp')
      const out=fs.openSync(tmp,'wx',0o600)
      try{
        try{fs.writeFileSync(out,data);fs.fsyncSync(out)}finally{fs.closeSync(out)}
        check(inspect(a.path)===a.stamp)
        fs.renameSync(tmp,a.path)
      }catch(e){fs.unlinkSync(tmp);throw e}
    }else{
      check(inspect(a.path)===a.stamp)
      fs.unlinkSync(a.path)
    }
    if(!cut){if(!windows)fs.unlinkSync(a.lock);fs.rmdirSync(a.dir)}
    for(const f of files)if(!f.optional || selected.has(f.path)){
      check(inspect(f.path,false,f.managed)===f.stamp)
      fs.unlinkSync(f.path)
    }
  })
}
