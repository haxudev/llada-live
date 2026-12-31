# Isolated scratch window, separate UI thread, no existing documents.
param([Int64]$Editor = 0)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
if (!$Editor) {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type 'using System;using System.Runtime.InteropServices;public class FixtureEdit { [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr CreateWindowEx(int e,string c,string title,int style,int x,int y,int w,int h,IntPtr parent,IntPtr menu,IntPtr instance,IntPtr param); }'
  $form = New-Object Windows.Forms.Form
  $form.Text='LLaDA Live - disposable editor test'
  $form.ShowInTaskbar=$false
  $hwnd=[FixtureEdit]::CreateWindowEx(0,'EDIT','',0x50000000,0,0,250,40,$form.Handle,[IntPtr]::Zero,[IntPtr]::Zero,[IntPtr]::Zero)
  if(!$hwnd.ToInt64()){throw 'No test control'}
  $timer=New-Object Windows.Forms.Timer
  $timer.Interval=14000;$timer.Add_Tick({$form.Close()});$timer.Start()
  $form.Add_Shown({[Console]::WriteLine($hwnd.ToInt64());[Console]::Out.Flush()})
  [Windows.Forms.Application]::Run($form)
  exit
}
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
. (Join-Path $PSScriptRoot '..\..\server\mcp\windowsDesktop\editor.ps1')
$node=[Windows.Automation.AutomationElement]::FromHandle([IntPtr]$Editor)
$parent=[Windows.Automation.TreeWalker]::RawViewWalker.GetParent($node)
if ($parent.Current.Name -cne 'LLaDA Live - disposable editor test' -or $node.Current.ClassName -ne 'Edit'){throw 'Not a test control'}
$text='LLaDA Live - 测试草稿'
$result=Set-Draft $node $text
if(!$result.verified){throw 'Readback failed'}
$blocked=$false
try{ Set-Draft $node 'overwrite' }catch{$blocked=$true}
if(!$blocked -or (ReadValue $node) -cne $text){throw 'Must not overwrite'}
Write-Output 'UIA_BLANK_EDITOR_WRITE_READBACK_AND_REFUSAL_OK'
