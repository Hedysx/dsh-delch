const fs=require('node:fs'),path=require('node:path')
// Test-only. Use the installed, trusted desktop resources and a new temp directory.
if(process.platform!=='win32'||!process.argv[2]||!process.argv[3])throw Error('win-fixture.cjs <resources> <new test directory>')
const root=path.resolve(process.argv[2])
const fd=fs.openSync(path.join(root,'app.asar'),'r')
function read(at,len){
 const b=Buffer.alloc(len)
 if(fs.readSync(fd,b,0,len,at)!==len)throw Error('short read')
 return b
}
const start=8+read(0,8).readUInt32LE(4)
const tree=JSON.parse(read(16,read(12,4).readUInt32LE()).toString())
function entry(file){return file.split('/').reduce((a,k)=>a?.files?.[k],tree)}
for(const name of ['package.json','dsh/package.json','dsh/node_modules/@deepseek-ai/dsh-session-persistence-jsonl/package.json','dsh/node_modules/koffi/package.json']){
 const item=entry(name)
 if(!item)throw Error('missing '+name)
 const json=JSON.parse(item.unpacked?fs.readFileSync(path.join(root,'app.asar.unpacked',name)):read(start+Number(item.offset),item.size))
 console.log(name,json.name,json.version,item.unpacked)
}

// Reproduce Electron's virtual app.asar directory for a plain Node test worker.
const out=path.resolve(process.argv[3],'resources','app.asar')
fs.mkdirSync(path.resolve(process.argv[3]))
fs.mkdirSync(path.dirname(out))
fs.mkdirSync(out)
function copy(name,item){
 const dest=path.join(out,name)
 if(!dest.startsWith(out+path.sep)||item.link)throw Error(name)
 if(item.files){
   if(name==='dsh/node_modules/koffi'||name==='dsh/node_modules/@koromix'){
     fs.mkdirSync(path.dirname(dest),{recursive:true})
     fs.symlinkSync(path.join(root,'app.asar.unpacked',name),dest,'junction')
     return
   }
   for(const [k,v] of Object.entries(item.files)){
     if(!/^[^\\/:]+$/.test(k)||k==='..'||k==='.')throw Error(k)
     copy(name+'/'+k,v)
   }
 }else if(/\.(?:[cm]?js|json|ya?ml|node)$/.test(name)){
   const data=item.unpacked?fs.readFileSync(path.join(root,'app.asar.unpacked',name)):read(start+Number(item.offset),item.size)
   if(item.integrity&&require('node:crypto').createHash('sha256').update(data).digest('hex')!==item.integrity.hash)throw Error(name)
   fs.mkdirSync(path.dirname(dest),{recursive:true})
   fs.writeFileSync(dest,data,{flag:'wx'})
 }
}
copy('package.json',entry('package.json'))
copy('dsh',entry('dsh'))
fs.closeSync(fd)
