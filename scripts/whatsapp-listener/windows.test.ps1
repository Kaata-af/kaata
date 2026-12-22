# Use the production adapter with synthetic snapshots. No Windows alerts are requested.
. "$PSScriptRoot\windows.ps1"
$script:scan = 0
$script:then = [DateTimeOffset]::UtcNow.AddHours(-1)
$script:now = [DateTimeOffset]::UtcNow.AddSeconds(1)

function New-TestToast($Id, $When, $Title, $Text, $App = '5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App') {
    $visual = [pscustomobject]@{ Fields = @(@{Text = $Title}, @{Text = $Text}) }
    $visual | Add-Member ScriptMethod GetBinding { return $this }
    $visual | Add-Member ScriptMethod GetTextElements { return $this.Fields }
    [pscustomobject]@{
        AppInfo = @{ AppUserModelId = $App }
        Id = $Id
        CreationTime = $When
        Notification = @{ Visual = $visual }
    }
}

function Get-WindowsToasts {
    New-TestToast 1 $script:then '+12025550100' 'Old preview'
    if ($script:scan -eq 0) { return }
    New-TestToast 3 $script:now '+12025550100' 'Another application' 'another.app!App'
    New-TestToast 4 $script:now '+12025550101' 'Personal'
    New-TestToast 5 $script:now '+12025550100 in Group' 'Ambiguous'
    New-TestToast 6 $script:now '+12025550100' '3 new messages'
    New-TestToast 7 $script:now '+12025550100' ''
    New-TestToast 8 $script:then '+12025550100' 'Restored after startup'
    if ($script:scan -lt 3) {
        New-TestToast 2 $script:now '+1 (202) 555-0100' 'Hello'
    } else {
        New-TestToast 2 $script:now.AddSeconds(2) '+1 202 555 0100' 'Monthly'
    }
}

function Start-Sleep($Milliseconds) {
    $script:scan++
    if ($script:scan -eq 4) { throw 'End of synthetic test' }
}

try { Start-KaataListener } catch {
    if ($_.Exception.Message -ne 'End of synthetic test') { throw }
}
