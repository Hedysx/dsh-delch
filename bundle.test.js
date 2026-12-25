import {pathToFileURL} from 'node:url'
import {anchor as hostAnchor} from './platform.js'
import {createRequire} from 'node:module'
import fs from 'node:fs'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'

test('Harness loads the packaged bundle and registers /delch',async t=>{
  const anchor=hostAnchor()
  const r=createRequire(anchor)
  const boot=r('@deepseek-ai/dsh-app-boot')
  const dir=fs.mkdtempSync(join(tmpdir(),'delch-profile-'))
  t.after(()=>fs.rmSync(dir,{recursive:true}))
  const pkg=join(dir,'node_modules/dsh-delch')
  fs.mkdirSync(pkg,{recursive:true})
  const {version}=r(join(process.cwd(),'package.json'))
  execFileSync('tar',['-xzf','dsh-delch-'+version+'.tgz','--strip-components=1','-C',pkg])
  const manifest=r(join(pkg,'package.json'))
  assert.equal(manifest.version,version)
  const files=boot.bundlePatchPaths(pkg,manifest.dsh.bundle)
  assert.equal(files.length,1)
  const patches=boot.loadOverlayPatches('dsh',files[0])
  assert.equal(patches[0].insert[0].name,manifest.name)
  fs.writeFileSync(join(dir,'package.json'),JSON.stringify({private:true,name:'dsh-profile-test',dependencies:{'dsh-delch':version},dsh:{profile:{bundles:['dsh-delch']}}}))
  const loaded=boot.readBundlePatches('dsh',{dir,installAnchor:anchor})
  assert.equal(loaded[0].insert[0].name,'dsh-delch')
  const ctx=new (r('@deepseek-ai/cordis').Context)()
  ctx.plugin(r('@deepseek-ai/dsh-commands').default)
  ctx.plugin(await import(pathToFileURL(createRequire(join(dir,'package.json')).resolve(loaded[0].insert[0].name))))
  await new Promise(resolve=>setImmediate(resolve))
  assert(ctx.commands.list({ctx}).some(c=>c.name==='delch-update'))
  assert(ctx.commands.list({ctx}).some(c=>c.name==='delch-delete'))
  assert(ctx.commands.list({ctx}).some(c=>c.name==='delch'))
})
