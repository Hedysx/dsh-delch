import {join} from 'node:path'

// The script is constant. The title is data, never PowerShell source.
const script=`
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
[Windows.Forms.Application]::EnableVisualStyles()
$form=New-Object Windows.Forms.Form
$form.Text='会话清理'
$form.StartPosition='CenterScreen'
$form.FormBorderStyle='FixedDialog'
$form.MaximizeBox=$false
$form.MinimizeBox=$false
$form.TopMost=$true
$form.ClientSize=New-Object Drawing.Size(520,190)
$label=New-Object Windows.Forms.Label
$label.SetBounds(20,18,480,110)
$label.UseMnemonic=$false
$label.Text=$env:DELCH_MESSAGE
$form.Controls.Add($label)
function Button($text,$left,$result){
  $b=New-Object Windows.Forms.Button
  $b.SetBounds($left,140,150,34)
  $b.Text=$text
  $b.DialogResult=$result
  $form.Controls.Add($b)
  return $b
}
$cancel=Button '取消' 20 'Cancel'
$form.CancelButton=$cancel
$form.AcceptButton=$cancel
$form.ActiveControl=$cancel
if($env:DELCH_MODE -eq 'confirm'){
  $label.Text+=[Environment]::NewLine+'删除后无法恢复。「删除」保留附件。'
  if($env:DELCH_FILES -eq 'yes'){$files=Button '连同附件删除' 185 'Yes'}
  $delete=Button '删除' 350 'OK'
}else{$cancel.Text='知道了'}
$result=$form.ShowDialog()
$form.Dispose()
[Console]::Write($result.ToString())
`
export async function windowsAsk(execute,mode,text,count){
  const exe=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
  const {stdout}=await execute(exe,['-NoProfile','-NonInteractive','-STA','-EncodedCommand',
    Buffer.from(script,'utf16le').toString('base64')],{windowsHide:true,timeout:300000,
    env:{...process.env,DELCH_MODE:mode,DELCH_MESSAGE:text,DELCH_FILES:count?'yes':'no'}})
  if(mode!=='confirm')return true
  const answer=stdout.trim()
  if(answer==='OK')return {choice:'0',include:false}
  if(answer==='Yes'&&count>0)return {choice:'0',include:true}
  return false
}
