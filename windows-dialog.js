// Run user32 on a worker thread so the Harness event loop stays responsive.
const foreground=0x40000|0x10000 // MB_TOPMOST | MB_SETFOREGROUND
const confirmation=foreground|0x30|0x100|1 // warning, default Cancel, OK/Cancel
export const nativeDialog={
  init(koffi){
    const box=koffi.load('user32.dll').func('__stdcall','MessageBoxW','int',
      ['void*','str16','str16','uint'])
    this.show=(text,flags)=>new Promise((resolve,reject)=>{
      box.async(null,text,'会话清理 · dsh-delch',flags,(err,code)=>{
        if(err||!code)reject(err||Error('Windows 无法显示确认窗口。'))
        else resolve(code)
      })
    })
  }
}
export async function windowsAsk(mode,text,count){
  if(mode!=='confirm')return nativeDialog.show(text,foreground|0x40)
  const detail=count?'下一步可选择是否删除附件。':'工作区文件将保留。'
  if(await nativeDialog.show(text+'\n删除后无法恢复。'+detail,confirmation)!==1)return false
  if(!count)return {choice:'0',include:false}
  // MB_YESNOCANCEL, default Cancel. No means keep all attachments.
  const answer=await nativeDialog.show(text+'\n是否同时删除 '+count+' 个候选附件？外部引用可能失效。\n是：连同附件删除\n否：仅删除对话\n取消：不做任何删除',foreground|0x30|0x200|3)
  if(answer!==6&&answer!==7)return false
  return {choice:'0',include:answer===6}
}
