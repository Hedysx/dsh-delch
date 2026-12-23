import {trackAgents} from './lifecycle.js'
import {requestDelete} from './launch.js'
import {updater} from './update.js'
export const name = 'delch'
export const inject = ['commands']
export function apply(ctx) {
  let tracker
  ctx.inject?.(['agents'],scope=>{
    scope.effect(()=>{
      tracker=trackAgents(scope.agents)
      return tracker.stop
    },'delch session handles')
  })
  ctx.effect(function* () {
    yield ctx.commands.register({
      definitionId:'dsh-delch-delete',name:'delch-delete',recordInput:false,
      description:'打开本机会话删除确认窗口',handler:invocation=>requestDelete(invocation,tracker)
    })
    yield ctx.commands.register({
      definitionId:'dsh-delch-update',name:'delch-update',
      description:'检查 dsh-delch 在线更新，确认后由 Harness 安装',
      handler:updater(()=>ctx.get('pluginManager'))
    })
    yield ctx.commands.register({
      definitionId:'dsh-delch', name:'delch',
      description:'永久删除历史会话与产物（本机离线确认）',
      async handler() {
        return {kind:'success',text:'输入 /delch-update 检查插件更新。点击侧栏对话的 … → 删除对话。确认一次即可删除整个对话。按轮次清理请使用终端工具。聊天输入不会触发删除。'}
      }
    })
  }, 'delch')
}
