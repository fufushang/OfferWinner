param([Parameter(Mandatory)][int]$AppProcess,[switch]$ExpectFailure)
$ErrorActionPreference = 'Stop'
$env:PSModulePath = (Join-Path $PSHOME 'Modules') + [IO.Path]::PathSeparator + $env:PSModulePath
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
if ($ExpectFailure) {
    Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class TestUpdateNotice {
    private delegate bool Callback(IntPtr window, IntPtr param);
    [DllImport("user32")] static extern bool EnumWindows(Callback cb, IntPtr p);
    [DllImport("user32")] static extern int GetWindowThreadProcessId(IntPtr h, out int pid);
    [DllImport("user32",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder text,int max);
    [DllImport("user32")] static extern bool PostMessage(IntPtr h,uint msg,IntPtr w,IntPtr l);
    public static bool Close(int pid) {
        bool found=false;
        EnumWindows((h,p)=>{
            int owner;GetWindowThreadProcessId(h,out owner);
            if(owner!=pid)return true;
            var title=new StringBuilder(160);GetWindowText(h,title,title.Capacity);
            if(title.ToString()!="Update unavailable" && title.ToString()!="更新未完成")return true;
            found=PostMessage(h,0x0010,IntPtr.Zero,IntPtr.Zero);
            return false;
        },IntPtr.Zero);
        return found;
    }
}
'@
}
function Invoke-TestButton([string]$label, [string]$dialogTitle) {
    $desktop = [Windows.Automation.AutomationElement]::RootElement
    $processFilter = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ProcessIdProperty, $AppProcess)
    $buttonFilter = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::NameProperty, $label)
    $translated = if ($label -eq 'Install update') { '立即更新' } else { '立即重启' }
    $localized = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::NameProperty, $translated)
    $deadline = [DateTime]::UtcNow.AddSeconds(180)
    do {
        # The native relaunch may finish before UI Automation observes the button.
        # The caller independently verifies the new executable and saved state.
        if ($label -eq 'Restart now' -and !(Get-Process -Id $AppProcess -ErrorAction SilentlyContinue)) { return }
        if ($dialogTitle -and [TestUpdateNotice]::Close($AppProcess)) {
            Write-Output "Acknowledged Update unavailable"
            return
        }
        foreach ($window in $desktop.FindAll([Windows.Automation.TreeScope]::Children, $processFilter)) {
            if ($label -eq 'Install update') {
                $nextTitle = if ($ExpectFailure) { 'Update unavailable' } else { 'Update installed' }
                if ($window.Current.Name -eq $nextTitle) { return }
            }
            if ($dialogTitle) {
                $notice = $window.FindFirst([Windows.Automation.TreeScope]::Descendants, (New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::NameProperty, 'The update could not be installed. You can keep using this version and retry at next startup.')))
                if ($window.Current.Name -notin @($dialogTitle,'更新未完成') -and !$notice) { continue }
                $type = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::Button)
                $button = $window.FindAll([Windows.Automation.TreeScope]::Descendants,$type) | Where-Object { $_.Current.Name -in @('OK','确定','確定','知道了') } | Select-Object -First 1
            } else {
                $button = $window.FindFirst([Windows.Automation.TreeScope]::Descendants, $buttonFilter)
                if (!$button) { $button = $window.FindFirst([Windows.Automation.TreeScope]::Descendants, $localized) }
            }
            if ($button) {
                $button.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
                Write-Output "Selected $label"
                return
            }
        }
        Start-Sleep -Milliseconds 200
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "Timed out waiting for $label"
}
Invoke-TestButton 'Install update'
if ($ExpectFailure) { Invoke-TestButton 'Acknowledge failure' 'Update unavailable' }
else { Invoke-TestButton 'Restart now' }
