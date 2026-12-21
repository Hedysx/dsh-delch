import {updater} from './update.js'
export const name = 'delch'
export const inject = ['commands']
export function apply(ctx) {
  ctx.effect(function* () {
    yield ctx.commands.register({
      definitionId:'dsh-delch-update',name:'delch-update',
      description:'检查 dsh-delch 在线更新，确认后由 Harness 安装',
      handler:updater(()=>ctx.get('pluginManager'))
    })
    yield ctx.commands.register({
      definitionId:'dsh-delch', name:'delch',
      description:'永久删除历史会话与产物（本机离线确认）',
      async handler() {
        return {kind:'success',text:'输入 /delch-update 检查插件更新。删除前请完全退出 Harness，在本机终端执行 dsh-delch。选择会话和起始轮次后逐项确认。聊天输入不会触发删除。'}
      }
    })
  }, 'delch')
}
