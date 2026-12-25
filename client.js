// Harness rc.4 / rc.5 web module. All UI is mounted through declared slots.
window.__ModuleLoader__.load({
  id:'dsh-delch',
  factory:require=>{
    const React=require('react')
    const h=React.createElement
    const id='dsh-delch', current='0.1.14'
    const repo='Hedysx/dsh-delch'
    const button={font:'inherit',fontSize:13,color:'inherit',background:'transparent',border:'1px solid color-mix(in srgb,currentColor 22%,transparent)',borderRadius:8,padding:'6px 12px',cursor:'pointer'}
    const highlight={...button,color:'light-dark(#854d0e,#ffbd52)',background:'#f59e0b18',borderColor:'#f59e0b55'}
    function apply(ctx){
      const listeners=new Set()
      let state={phase:'idle'}, checked=0,controller,disposed=false
      const set=value=>{
        if(disposed)return
        state=value
        for(const fn of listeners)fn()
      }
      const subscribe=fn=>{listeners.add(fn);return ()=>listeners.delete(fn)}
      const snapshot=()=>state
      async function check(force=false){
        if(disposed||['checking','installing','done'].includes(state.phase)||(!force&&Date.now()-checked<900000))return
        controller=new AbortController()
        const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(12000)])
        const read=async path=>{
          const r=await fetch('https://api.github.com/repos/'+repo+path,{signal,credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'})
          if(!r.ok)throw Error()
          return r.json()
        }
        set({phase:'checking'})
        try{
          const manager=ctx.remote.pluginManager
          const listing=await manager.listBundles({names:[id]})
          const pkg=listing.ok&&listing.value.find(x=>x.name===id)
          if(!pkg||pkg.version!==current)throw Error()
          if(pkg.update==='registry'){
            const response=await manager.listVersions(id,{})
            const list=response.ok&&response.value
            if(list.status!=='listed'||list.installed!==current)throw Error()
            const candidate=list.versions.find(x=>x.bundle&&!x.incompatible&&!x.prerelease&&!x.deprecated&&x.tags.includes('latest'))
            checked=Date.now()
            set(candidate?{phase:'available',v:candidate.version,registry:list.registry,source:'registry'}:{phase:'latest'})
            return
          }
          const {sha}=await read('/commits/main')
          if(typeof sha!=='string'||!/^[a-f0-9]{40}$/.test(sha))throw Error()
          const file=await read('/contents/package.json?ref='+sha)
          if(file.encoding!=='base64'||file.content.length>90000)throw Error()
          const p=JSON.parse(atob(file.content)),v=p.version
          if(p.name!==id||typeof v!=='string'||!/^(0|[1-9]\d{0,8})(\.(0|[1-9]\d{0,8})){2}$/.test(v)||p.dsh?.bundle?.patch!=='./cordis.patch.yml')throw Error()
          const delta=v.split('.').map((n,i)=>Number(n)-Number(current.split('.')[i])).find(n=>n!==0)
          checked=Date.now()
          set(delta>0?{phase:'available',v,sha,spec:'https://github.com/'+repo+'.git#'+sha}:{phase:'latest'})
        }catch{
          checked=Date.now()-840000
          set({phase:'failed'})
        }
      }
      async function install(target){
        if(disposed||state!==target||target.phase!=='available')return
        set({phase:'installing'})
        try{
          const manager=ctx.remote.pluginManager
          const listing=await manager.listBundles({names:[id]})
          const pkg=listing.ok&&listing.value.find(x=>x.name===id)
          if(!pkg||pkg.version!==current)throw Error()
          if(target.source==='registry'&&pkg.update!=='registry')throw Error()
          if(!target.source&&pkg.update!=='git'){
            set({...target,phase:'migration'})
            return
          }
          if(disposed)return
          const answer=await manager.updateBundle(id,target.v,target.source==='registry'?{registry:target.registry}:{spec:target.spec})
          const result=answer.ok&&answer.value.result
          if(!result||result.error||!['applied','restart-required'].includes(result.application))throw Error()
          set({phase:'done',v:target.v})
        }catch{set({phase:'lost'})}
      }
      function useVersion(){
        const data=React.useSyncExternalStore(subscribe,snapshot)
        React.useEffect(()=>{
          check()
          const timer=setInterval(()=>{if(!document.hidden)check()},900000)
          return ()=>clearInterval(timer)
        },[])
        return data
      }
      function Badge(){
        const s=useVersion()
        return s.v&&s.phase!=='done'?h('span',{style:{...highlight,cursor:'default',fontSize:12,padding:'2px 8px',borderRadius:16}},'可更新'):null
      }
      function Actions({panel=false}){
        const s=useVersion()
        const [opened,open]=React.useState(null)
        const dialog=React.useRef(null)
        React.useEffect(()=>{
          if(opened?.phase==='available'&&s.phase==='migration'&&opened.sha===s.sha)open(s)
          if(opened===s&&dialog.current&&!dialog.current.open)dialog.current.showModal()
        },[opened,s])
        const labels={idle:'检查更新',checking:'检查中…',latest:'已是最新版 · 重新检查',failed:'检查失败 · 重试',installing:'正在更新…',lost:'请核对版本 · 重试',done:'已更新 · 请重启'}
        const available=['migration','available'].includes(s.phase)
        return h(React.Fragment,null,
          h('button',{type:'button',style:available?highlight:button,disabled:['checking','installing','done'].includes(s.phase),
            onClick:()=>available?open(s):check(true)},available?(panel?'新版本 ↑ v':'↻ 更新到 ')+s.v:labels[s.phase]),
          opened===s&&available?h('dialog',{ref:dialog,onClose:()=>open(null),'aria-label':'更新会话清理',style:{color:'CanvasText',background:'Canvas',padding:24,border:'1px solid #8885',borderRadius:14,maxWidth:'min(420px,80vw)',overflowWrap:'anywhere'}},
            h('strong',null,'会话清理 · v'+current+' → v'+s.v),
            h('p',null,s.source==='registry'?'来源 npm · dsh-delch':'来源 GitHub · '+repo+' · '+s.sha.slice(0,10)),
            s.phase==='migration'?h('div',null,'当前安装来源不支持直接更新。请复制以下固定地址，在插件管理器中重新安装。',h('p',{style:{userSelect:'all'}},s.spec)):
              h('p',null,'Harness 将替换当前插件，期间可能短暂停用。单独安装的终端工具不会更新。'),
            h('button',{style:button,onClick:()=>dialog.current.close()},'关闭'),
            s.phase==='available'?h('button',{style:{...highlight,marginLeft:10},onClick:()=>install(s)},'确认更新'):null):null)
      }
      function Panel(){
        return h('main',{style:{padding:'48px 6%',overflow:'auto',height:'100%',boxSizing:'border-box'}},
          h('header',{style:{display:'flex',alignItems:'center',gap:12,flexWrap:'wrap'}},
            h('h2',{style:{margin:0}},'会话清理'),h('span',{style:{opacity:.65}},'v'+current),h(Actions,{panel:true})),
          h('section',{style:{border:'1px solid #8884',borderRadius:14,padding:22,marginTop:26,maxWidth:680,lineHeight:1.7}},
            h('strong',null,'离线删除会话与历史记录'),
            h('p',null,'在左侧会话的 … 菜单点击「删除对话」，确认后即可删除整个对话。按轮次清理请使用终端工具。'),
            h('p',null,'确认后自动释放空闲会话。升级前已打开的会话可能需要重启一次。永久删除无法撤销。'),
            h('code',{style:{userSelect:'all'}},'dsh-delch')))
      }
      const gitDetail=Component=>({subject})=>subject?.pkg?.name===id&&subject.pkg.update==='git'?h(Component):null
      const pendingRefresh=new Map()
      function DeleteItem({sessionId,useMenuOpenState}){
        const [,setOpen]=useMenuOpenState()
        async function start(){
          setOpen(false)
          let notice
          if(globalThis.navigator?.platform?.startsWith('Win')&&globalThis.document?.body){
            notice=document.createElement('div')
            notice.setAttribute('role','status')
            notice.textContent='正在准备删除确认，请稍候…'
            notice.style.cssText='position:fixed;bottom:28px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#242424;color:white;padding:10px 16px;border-radius:10px;pointer-events:none'
            document.body.appendChild(notice)
            setTimeout(()=>notice.remove(),4500)
          }
          let step='读取会话列表'
          try{
            const result=await ctx.remote.session.list({})
            if(!result.ok)throw result.error
            const target=result.value.items.find(x=>x.sessionId===sessionId)
            if(!target)throw Error('列表已变化，请刷新后重新选择。')
            if(target.running)throw Error('请先停止该对话的任务。')
            step='打开目标会话'
            await ctx.sessions.using(sessionId,{source:'workspaceOperation'},async reference=>{
              const state=reference.binding.session.getSnapshot()
              if(state.openState!=='open')throw state.openError??Error('请先打开该历史会话后重试。')
              step='执行 /delch-delete'
              pendingRefresh.set(sessionId,Date.now()+1800000)
              const answer=await ctx.remote.commands.execute(sessionId,'/delch-delete',[])
              if(!answer.ok)throw answer.error
              if(!answer.value)throw Error('命令未注册，请确认插件已启用并完全重启 Harness。')
              const result=answer.value.result
              if(result?.kind!=='success')throw Error(result?.text||'宿主未返回成功状态，请核对操作结果。')
            })
          }catch(error){
            notice?.remove()
            pendingRefresh.delete(sessionId)
            const code=error?.code?' ['+String(error.code).slice(0,60)+']':''
            const message=String(error?.message||'请打开目标会话并检查插件是否已启用。').slice(0,240)
            window.alert('dsh-delch '+current+' · '+step+'失败'+code+'\n'+message)
          }
        }
        return h('button',{type:'button',role:'menuitem',onClick:start,
          onMouseEnter:e=>{e.currentTarget.style.backgroundColor='rgba(239,68,68,.14)'},
          onMouseLeave:e=>{e.currentTarget.style.backgroundColor='transparent'},
          style:{...button,display:'flex',alignItems:'center',gap:8,fontSize:'inherit',padding:'7px 10px',
            transition:'background-color 120ms ease',color:'light-dark(#b42318,#ff7875)',width:'100%',textAlign:'left',border:0}},
          h(Icon,{size:16}),'删除对话')
      }
      function Icon({size=18}){
        return h('svg',{width:size,height:size,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.6,strokeLinecap:'round','aria-hidden':true},
          h('path',{d:'M3 6h18M9 6V3h6v3M5 6l1 14a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1l1-14M10 10v7m4-7v7'}))
      }
      ctx.effect(function*(){
        yield ()=>{disposed=true;controller?.abort();listeners.clear()}
        if(ctx.remote?.$on)yield ctx.remote.$on('api-session/removed',sessionId=>{
          const until=pendingRefresh.get(sessionId)
          pendingRefresh.delete(sessionId)
          if(until>Date.now())setTimeout(()=>{
            if(!disposed)void ctx.sessions.refresh().catch(()=>{})
          },1000)
        })
        for(const [name,options,component] of [
          ['main',{key:id},Panel],
          ['sidebar.workspaces.session.menu.item',{id:'delch-delete',order:900},DeleteItem],
          ['sidebar.panellist',{id,label:'会话清理',order:25},Icon],
          ['plugins.detail.actions',{id},gitDetail(Actions)],
          ['plugins.detail.badge',{id},gitDetail(Badge)]
        ])yield ctx.slots.inject(name,()=>ctx.slots.register({name,...options},component))
      },'delch update views')
    }
    return {inject:['slots','remote','remote.pluginManager','sessions','remote.session','remote.commands'],apply}
  },
  meta:()=>({stylesheets:{}})
})
