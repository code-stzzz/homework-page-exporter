# Run from Windows PowerShell after loading the unpacked Edge extension.
param(
    [ValidatePattern('^[a-p]{32}$')]
    [string]$ExtensionId,
    [string]$PythonPath,
    [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'HomeworkFeedbackConnector'),
    [switch]$BuildOnly
)
$ErrorActionPreference = 'Stop'
if (!$BuildOnly -and !$ExtensionId) {
    $ExtensionId = Read-Host 'Enter the 32-letter extension ID from edge://extensions'
    if ($ExtensionId -cnotmatch '^[a-p]{32}$') { throw 'Invalid extension ID.' }
}
if (!$PythonPath) { $PythonPath = (Get-Command python.exe -CommandType Application | Select-Object -First 1).Source }
$PythonPath = (Resolve-Path -LiteralPath $PythonPath).Path
& $PythonPath -c 'import sys; sys.exit(0 if sys.version_info >= (3,10) else 1)'
if ($LASTEXITCODE -ne 0) { throw 'Python 3.10 or newer is required.' }
$project = if (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'homework_feedback/native_host.py')) { $PSScriptRoot } else { Split-Path -Parent $PSScriptRoot }
if (!(Test-Path -LiteralPath (Join-Path $project 'homework_feedback/native_host.py'))) { throw 'The homework feedback program is missing.' }
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
if (!(Test-Path -LiteralPath $compiler)) { $compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework/v4.0.30319/csc.exe' }
if (!(Test-Path -LiteralPath $compiler)) { throw 'Windows .NET Framework C# compiler is required.' }
New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
$installPath = (Resolve-Path -LiteralPath $InstallDir).Path
$launcher = Join-Path $installPath 'HomeworkFeedbackHost.exe'
& $compiler /nologo /target:exe "/out:$launcher" (Join-Path $PSScriptRoot 'Launcher.cs')
if ($LASTEXITCODE -ne 0) { throw 'The local launcher could not be built.' }
[System.IO.File]::WriteAllLines((Join-Path $installPath 'launcher.settings'), [string[]]@($PythonPath, $project))
if ($BuildOnly) { Write-Output $launcher; exit 0 }
$manifest = Join-Path $installPath 'com.homework.feedback.json'
$payload = @{
    name = 'com.homework.feedback'
    description = 'Local C++ homework batch feedback'
    path = $launcher
    type = 'stdio'
    allowed_origins = @("chrome-extension://$ExtensionId/")
} | ConvertTo-Json
[System.IO.File]::WriteAllText($manifest, $payload)
$registryKey = 'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\com.homework.feedback'
New-Item -Path $registryKey -Force | Out-Null
Set-Item -Path $registryKey -Value $manifest
Write-Output "Connector installed for $ExtensionId. Reports will be saved under $project\runs"
