# Windows PowerShell 5.1: fixed operations only; no user-supplied commands or selectors to evaluate.
$ErrorActionPreference='Stop'
[Console]::InputEncoding=[Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$r=[Console]::In.ReadToEnd() | ConvertFrom-Json
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$A=[System.Windows.Automation.AutomationElement]
$names=@{'记事本'=@('notepad');'计算器'=@('CalculatorApp','Calculator');'文件资源管理器'=@('explorer')}
if(!$names.ContainsKey($r.app)){throw 'Unsupported app'}
function Emit($v) { [Console]::WriteLine((ConvertTo-Json -InputObject $v -Depth 4 -Compress)) }
function MatchesApp($node) {
  $c=$node.Current
  if ($r.app -eq '文件资源管理器' -and $c.ClassName -notin @('CabinetWClass','ExploreWClass')) {return $false}
  $p=Get-Process -Id $c.ProcessId -ErrorAction SilentlyContinue
  if(!$p -or $p.ProcessName -notin $names[$r.app]) {return $false}
  $bin=$p.Path
  return ($bin -like "$env:windir\*" -or $bin -like "$env:ProgramFiles\WindowsApps\Microsoft.Windows*")
}
. (Join-Path $PSScriptRoot 'editor.ps1')
if ($r.op -eq 'open_application') {
  $apps=@{'记事本'='System32\notepad.exe';'计算器'='System32\calc.exe';'文件资源管理器'='explorer.exe'}
  Start-Process -FilePath (Join-Path $env:windir $apps[$r.app]) -WindowStyle Normal
  Emit @{requested=$r.app}; exit
}
$wins=$A::RootElement.FindAll([Windows.Automation.TreeScope]::Children,[Windows.Automation.Condition]::TrueCondition)
$selected=$null; $list=@()
foreach($win in $wins) {
  try {
    if(!(MatchesApp $win)){continue}
    $handle=[string]$win.Current.NativeWindowHandle
    $list+=@{window=$handle;title=$win.Current.Name}
    if($r.window -ceq $handle) {$selected=$win}
  } catch {continue}
}
if($r.op -eq 'list_windows'){Emit $list; exit}
if(!$selected){throw 'Window not found'}
if ($r.op -in @('press_shortcut','focus_window')) {
  $selected.SetFocus()
  if($r.op -eq 'press_shortcut') {
    $keys=@{'Ctrl+A'='^a';'Ctrl+F'='^f';'Esc'='{ESC}'}
    if(!$keys.ContainsKey($r.key)){throw 'Key not allowed'}
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type 'using System;using System.Runtime.InteropServices;public class ActiveWindow { [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); }'
    if([ActiveWindow]::GetForegroundWindow().ToInt64() -ne [long]$r.window){throw 'Focus changed'}
    [Windows.Forms.SendKeys]::SendWait($keys[$r.key])
  }
  Emit @{operation=$r.op};exit
}
$nodes=$selected.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)
$rows=@();$found=$null;$verified=$false
foreach($n in $nodes) {
  $c=$n.Current
  if($c.IsPassword -or $c.IsOffscreen -or !$c.IsControlElement){continue}
  $key=$n.GetRuntimeId() -join '.'
  if($r.element -ceq $key){$found=$n;break}
  $kind=$c.ControlType.ProgrammaticName.Replace('ControlType.','')
  if($r.op -eq 'find_element' -and ("$kind $($c.Name)").IndexOf($r.query,[StringComparison]::OrdinalIgnoreCase) -lt 0){continue}
  $value=''
  if ($kind -in @('Edit','Document','Text')) {$value=[string](ReadValue $n)}
  if($r.op -eq 'verify_state' -and ($value.Contains($r.expected) -or $c.Name.Contains($r.expected))) {$verified=$true;break}
  if($rows.Count -lt 65){$rows+=@{element=$key;name=$c.Name;kind=$kind;value=$value.Substring(0,[Math]::Min($value.Length,1500))}}
}
if($r.op -eq 'verify_state'){Emit @{verified=$verified};exit}
if($r.op -in @('inspect_window','find_element')){Emit $rows;exit}
if(!$found -or !$found.Current.IsEnabled -or !(MatchesApp $selected)){throw 'Stale element'}
if($r.op -eq 'click_element') {
  if($found.Current.ControlType -ne [Windows.Automation.ControlType]::Button) {throw 'Not a button'}
  if($r.app -ne '计算器' -and !($r.app -eq '文件资源管理器' -and $found.Current.Name -match '^(Back|Forward|Up|后退|前进|向上)( |$)')){throw 'Unsupported button'}
  $found.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
  Emit @{invoked=$true};exit
}
if($r.op -ne 'set_element_value' -or $r.app -ne '记事本' -or $found.Current.ControlType.ProgrammaticName -notin @('ControlType.Document','ControlType.Edit')){throw 'Unsupported operation'}
if($found.Current.ClassName -notmatch '^(RichEditD2DPT|Edit|RichEdit.*)$' -or $found.Current.ProcessId -ne $selected.Current.ProcessId){throw 'Not an editor'}
Emit (Set-Draft $found $r.text)
