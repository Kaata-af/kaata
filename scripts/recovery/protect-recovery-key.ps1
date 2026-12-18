$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$dir = Join-Path $env:LOCALAPPDATA 'Kaata-Recovery'
New-Item -ItemType Directory -Path $dir -Force | Out-Null
$file = Join-Path $dir 'recovery-key.asc.dpapi'
if (Test-Path -LiteralPath $file) { throw 'Existing recovery key backup. Verify before replacing.' }
$wslHome = (wsl.exe -d Ubuntu-24.04 --exec printenv HOME).Trim()
$armored = ((& wsl.exe -d Ubuntu-24.04 --exec gpg --homedir "$wslHome/.local/share/kaata-recovery/keys" --batch --armor --export-secret-keys) -join [Environment]::NewLine)
if ($LASTEXITCODE -ne 0 -or !$armored.StartsWith('-----BEGIN PGP PRIVATE KEY BLOCK-----') -or !$armored.Trim().EndsWith('-----END PGP PRIVATE KEY BLOCK-----')) { throw 'Key export failed' }
$bytes = [Text.Encoding]::ASCII.GetBytes($armored)
$armored = $null
$scope = [System.Security.Cryptography.DataProtectionScope]::CurrentUser
$protected = [System.Security.Cryptography.ProtectedData]::Protect($bytes,$null,$scope)
[IO.File]::WriteAllBytes($file,$protected)
$verified = [System.Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($file),$null,$scope)
if ([Convert]::ToBase64String($bytes) -cne [Convert]::ToBase64String($verified)) {throw 'Verify failed'}
[Array]::Clear($bytes,0,$bytes.Length)
[Array]::Clear($verified,0,$verified.Length)
Write-Output 'Protected and verified using Windows CurrentUser DPAPI'
