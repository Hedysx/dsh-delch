import {createRequire} from 'node:module'
import {scan,plan} from './store.js'
import * as plugin from './index.js'
const r=createRequire('/Applications/DeepSeek Harness.app/Contents/Resources/app/dsh/package.json')
const {restoreReleasedV4Artifact:v}=r('@deepseek-ai/dsh-session-format-v3-to-v4'),{KNOWN_SESSION_EVENT_TYPES:k}=r('@deepseek-ai/dsh-session')
const all=scan(process.env.HOME+'/.dsh')
for(const a of all)for(let i=1;i<=a.starts.length;i++){let p;try{p=plan(all,a,i)}catch{continue}
const {type,...header}=a.h
v({header,events:a.rows.slice(1,p.cut),inheritedEventCount:0},k);console.log('ok')}
const ctx=new (r('@deepseek-ai/cordis').Context)()
ctx.plugin(r('@deepseek-ai/dsh-commands').default)
ctx.plugin(plugin)
await new Promise(resolve=>setImmediate(resolve))
console.log(ctx.commands.list({ctx}))
