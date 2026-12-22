# Windows PowerShell 5.1 provides WinRT without an extra SDK or package.
[CmdletBinding()]
param([switch]$Check)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

function Get-WindowsToasts {
    if ($listener.GetAccessStatus().ToString() -ne 'Allowed') {
        throw 'Windows notification access is unavailable. No settings were changed.'
    }
    $operation = $listener.GetNotificationsAsync([Windows.UI.Notifications.NotificationKinds, Windows.UI.Notifications, ContentType=WindowsRuntime]::Toast)
    $task = $query.Invoke($null, @($operation))
    if (-not $task.Wait(10000)) { throw 'Windows notification query timed out.' }
    $task.Result
}

function Select-KaataPreview($Fields, $Config) {
    # Ambiguous group headers and saved contact names cannot identify a buyer.
    if ($Fields.Count -ne 2) { return }
    $title = $Fields[0].Text -replace '[\s()\u200e\u200f\u202a-\u202e\u2066-\u2069-]', ''
    if ($title -cnotmatch '^\+[1-9][0-9]{7,14}$') { return }
    $index = [Array]::IndexOf($Config.numbers, $title)
    if ($index -lt 0) { return }
    $body = $Fields[1].Text
    if ([string]::IsNullOrWhiteSpace($body)) { return }
    if ($body -match '^(?:WhatsApp|(?:\d+ )?(?:new )?messages?|(?:missed |incoming )?(?:voice |video )?call|notification hidden|checking for new messages)[.! ]*$') { return }
    # In alert-only mode, no preview or contact details leave this process.
    $eventData = @{ index = $index }
    if ($Config.draft) { $eventData.body = $body.Substring(0, [Math]::Min(1200, $body.Length)) }
    return $eventData
}

function Start-KaataListener {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $listener = [Windows.UI.Notifications.Management.UserNotificationListener, Windows.UI.Notifications, ContentType=WindowsRuntime]::Current
    $itemType = [Windows.UI.Notifications.UserNotification, Windows.UI.Notifications, ContentType=WindowsRuntime]
    $listType = [System.Collections.Generic.IReadOnlyList`1].MakeGenericType($itemType)
    $adapter = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
        $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation?1'
    } | Select-Object -First 1
    $query = $adapter.MakeGenericMethod($listType)
    if ($Check) {
        Get-WindowsToasts | Out-Null
        [Console]::WriteLine('Windows notification query succeeded. No message text was read.')
        return
    }

    $config = [Console]::ReadLine() | ConvertFrom-Json
    if (-not $config.numbers -or -not $config.parent) { throw 'No watch list or parent process.' }
    $parent = Get-Process -Id $config.parent
    $generic = [Windows.UI.Notifications.KnownNotificationBindings, Windows.UI.Notifications, ContentType=WindowsRuntime]::ToastGeneric
    $mutex = [Threading.Mutex]::new($false, 'Local\KaataGoldWhatsAppAlerts')
    try {
        try { $owns = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $owns = $true }
        if (-not $owns) { throw 'Another Kaata listener is already running.' }
        # Unpackaged processes may query WinRT but fail to register NotificationChanged.
        # Ignore the initial snapshot, even if Windows restores it after a restart.
        $started = [DateTimeOffset]::UtcNow
        $seen = @{}
        $first = $true
        while (-not $parent.HasExited) {
            $current = @{}
            foreach ($item in (Get-WindowsToasts)) {
                if ($item.AppInfo.AppUserModelId -cne '5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App') { continue }
                $key = '{0}-{1}' -f $item.Id, $item.CreationTime.UtcTicks
                $current[$key] = $true
                if ($first -or $seen.ContainsKey($key) -or $item.CreationTime -le $started) { continue }
                try {
                    $binding = $item.Notification.Visual.GetBinding($generic)
                    if ($null -eq $binding) { continue }
                    $preview = Select-KaataPreview @($binding.GetTextElements()) $config
                    if ($null -eq $preview) { continue }
                    $preview.key = $key
                    [Console]::WriteLine(($preview | ConvertTo-Json -Compress))
                } catch {
                    [Console]::Error.WriteLine('Skipped a notification that could not be decoded.')
                }
            }
            if ($first) { [Console]::WriteLine('ready') }
            $first = $false
            $seen = $current
            Start-Sleep -Milliseconds 3000
        }
    } finally {
        if ($owns) { $mutex.ReleaseMutex() }
        $mutex.Dispose()
    }
}

if ($MyInvocation.InvocationName -ne '.') { Start-KaataListener }
