import {spawnSync} from 'node:child_process'
import {macNode} from './platform.js'
const result=spawnSync(macNode(),['--test','test.js','bundle.test.js','update.test.js','live.test.js','platform.test.js'],{
  stdio:'inherit',env:{...process.env,ELECTRON_RUN_AS_NODE:'1'}
})
if(result.error)throw result.error
process.exitCode=result.status??1
