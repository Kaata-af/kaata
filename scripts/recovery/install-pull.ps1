$ErrorActionPreference = 'Stop'
$taskName = 'Kaata Encrypted Backup Pull'
$wsl = Join-Path $env:SystemRoot 'System32\wsl.exe'
$account = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) { throw 'Task already exists' }
$wslHome = (& $wsl -d Ubuntu-24.04 --exec printenv HOME).Trim()
if ($wslHome -notmatch '^/home/[a-z0-9_-]+$') { throw 'Check the Ubuntu home directory' }
$pull = "$wslHome/.local/share/kaata-recovery/pull-backup"
& $wsl -d Ubuntu-24.04 --exec test -x $pull
if ($LASTEXITCODE -ne 0) { throw 'Install pull-backup first' }
$action = New-ScheduledTaskAction -Execute $wsl -Argument "-d Ubuntu-24.04 --exec $pull"
$triggers = @((New-ScheduledTaskTrigger -AtLogOn -User $account))
foreach ($at in @("03:00","09:00","15:00","21:00")) {
  $triggers += New-ScheduledTaskTrigger -Daily -At $at
}
$settings = New-ScheduledTaskSettingsSet -Hidden -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 50)
$principal = New-ScheduledTaskPrincipal -UserId $account -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $triggers -Settings $settings -Principal $principal -Description "Pull the latest encrypted Kaata database dump over SSH. Verify it and run a monthly isolated restore drill in Ubuntu." | Select-Object TaskName,State
Start-ScheduledTask -TaskName $taskName
