# UIA providers differ between classic and modern Notepad. The caller resolves
# window + runtime ID and verifies process, control type and class on every request.
function EditorHandle($node) {
  $c=$node.Current
  if ($c.IsPassword -or $c.ClassName -notmatch '^(Edit|RichEdit.*)$' -or !$c.NativeWindowHandle) {throw 'Unsupported text control'}
  if (-not ('DraftEdit' -as [type])) {
    Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class DraftEdit {
  [DllImport("user32.dll",CharSet=CharSet.Unicode)]
  static extern IntPtr SendMessageTimeout(IntPtr h,uint msg,IntPtr count,StringBuilder buffer,uint flags,uint ms,out IntPtr result);
  static int Send(IntPtr h,uint msg,int count,StringBuilder buffer) {
    IntPtr result;
    if (SendMessageTimeout(h,msg,(IntPtr)count,buffer,2,1500,out result)==IntPtr.Zero) throw new InvalidOperationException();
    return result.ToInt32();
  }
  public static string Read(IntPtr h) {
    int length = Send(h,14,0,null);
    if (length==0) return "";
    var buffer = new StringBuilder(Math.Min(16000,length)+1);
    if(Send(h,13,buffer.Capacity,buffer)==0) throw new InvalidOperationException();
    return buffer.ToString();
  }
  public static void SetBlank(IntPtr h,string text) {
    var buffer=new StringBuilder(text);
    if(Send(h,14,0,null)!=0 || Send(h,12,0,buffer)==0) throw new InvalidOperationException();
  }
}
"@
  }
  return [IntPtr]$c.NativeWindowHandle
}
function ReadValue($node) {
  if ($node.Current.IsPassword) {return ''}
  $pattern=$null
  if ($node.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$pattern)) {return $pattern.Current.Value}
  if ($node.TryGetCurrentPattern([Windows.Automation.TextPattern]::Pattern,[ref]$pattern)) {return $pattern.DocumentRange.GetText(12200)}
  if ($node.Current.ClassName -match '^(Edit|RichEdit.*)$' -and $node.Current.NativeWindowHandle) {
    $handle=EditorHandle $node
    return [DraftEdit]::Read($handle)
  }
  return ''
}
function Set-Draft($found,[string]$text) {
  if($found.Current.IsPassword -or !$found.Current.IsEnabled -or $text.Contains([char]0)){throw 'Unsupported draft'}
  $pattern=$null
  if($found.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$pattern)) {
    if($pattern.Current.IsReadOnly -or $pattern.Current.Value.Length -ne 0){throw 'Editor not empty'}
    $pattern.SetValue($text)
  } else {
    $handle=EditorHandle $found
    if((ReadValue $found).Length -gt 0){throw 'Editor not empty'}
    [DraftEdit]::SetBlank($handle,$text)
  }
  $after=[string](ReadValue $found)
  return @{verified=($after.Replace("`r",'').TrimEnd("`n") -ceq $text.Replace("`r",'').TrimEnd("`n"))}
}
