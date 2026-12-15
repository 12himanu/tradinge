<#
.SYNOPSIS
    Backs up the database and storage/ into one encrypted, dated archive, then prunes old copies (P14-02).

.DESCRIPTION
    1. pg_dump (custom format) runs inside the postgres container and is copied out with
       `docker compose cp`. PowerShell redirection would re-encode the binary dump, so it is not used.
    2. storage/ (charts, reports) is added alongside it.
    3. 7-Zip packs both with AES-256 and encrypted file names (-mhe=on), then tests the archive.
    4. Keeps the newest 7 daily archives, plus the newest archive of each of the 4 weeks before them.

    The password is read from $env:USERPROFILE\.stock-ai-backup-key. It is created on the first run,
    readable only by you. KEEP A COPY OF THAT KEY SOMEWHERE ELSE: without it the archives can't be opened.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File infra/scripts/backup.ps1
    powershell -ExecutionPolicy Bypass -File infra/scripts/backup.ps1 -Destination D:\Backups\stock-ai
#>
param(
    [string]$Destination = 'C:\Backups\stock-ai-analyzer',
    [int]$KeepDaily = 7,
    [int]$KeepWeekly = 4
)

$ErrorActionPreference = 'Stop'
$root = Resolve-Path "$PSScriptRoot\..\.."
Set-Location $root

$sevenZip = 'C:\Program Files\7-Zip\7z.exe'
if (-not (Test-Path $sevenZip)) { throw "7-Zip not found at $sevenZip" }

New-Item -ItemType Directory -Force $Destination | Out-Null
$log = Join-Path $Destination 'backup.log'
function Write-Log([string]$message) {
    $line = '{0:yyyy-MM-dd HH:mm:ss}  {1}' -f (Get-Date), $message
    Write-Output $line
    Add-Content -Path $log -Value $line -Encoding utf8
}

# --- key -----------------------------------------------------------------------------------------
$keyFile = Join-Path $env:USERPROFILE '.stock-ai-backup-key'
if (-not (Test-Path $keyFile)) {
    $bytes = New-Object byte[] 32
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    [Convert]::ToBase64String($bytes) | Set-Content -Path $keyFile -Encoding ascii -NoNewline
    icacls $keyFile /inheritance:r /grant:r "$($env:USERNAME):(R,W)" | Out-Null
    Write-Log "Created a new backup key at $keyFile - copy it somewhere safe."
}
$key = (Get-Content $keyFile -Raw).Trim()

# --- dump ----------------------------------------------------------------------------------------
$stamp = Get-Date -Format 'yyyy-MM-dd_HHmm'
$work = Join-Path $env:TEMP "stock-ai-backup-$stamp"
New-Item -ItemType Directory -Force $work | Out-Null

try {
    Write-Log "Dumping the database..."
    docker compose exec -T postgres sh -c 'pg_dump -U $POSTGRES_USER -d $POSTGRES_DB -Fc -Z 6 -f /tmp/stock-ai.dump'
    if ($LASTEXITCODE -ne 0) { throw "pg_dump failed (exit $LASTEXITCODE). Is Docker running?" }
    docker compose cp postgres:/tmp/stock-ai.dump (Join-Path $work 'database.dump') | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Copying the dump out of the container failed.' }
    docker compose exec -T postgres rm -f /tmp/stock-ai.dump | Out-Null

    # Row counts at dump time, so a restore can be checked against them later.
    'select relname || chr(9) || n_live_tup from pg_stat_user_tables order by relname' |
        docker compose exec -T postgres sh -c 'psql -U $POSTGRES_USER -d $POSTGRES_DB -At' |
        Set-Content -Path (Join-Path $work 'row-estimates.tsv') -Encoding utf8

    Copy-Item -Recurse -Path (Join-Path $root 'storage') -Destination (Join-Path $work 'storage')

    # --- archive ---------------------------------------------------------------------------------
    $archive = Join-Path $Destination "stock-ai-$stamp.7z"
    Write-Log "Writing $archive"
    & $sevenZip a -t7z -mx=1 -mhe=on "-p$key" $archive "$work\*" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "7-Zip failed (exit $LASTEXITCODE)" }
    & $sevenZip t "-p$key" $archive | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'The archive failed its integrity test.' }
    $sizeMb = [math]::Round((Get-Item $archive).Length / 1MB, 1)
    Write-Log "OK: $archive ($sizeMb MB, tested)"
}
finally {
    Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
}

# --- rotation ------------------------------------------------------------------------------------
$all = Get-ChildItem $Destination -Filter 'stock-ai-*.7z' | Sort-Object Name -Descending
$keep = @($all | Select-Object -First $KeepDaily)
$older = $all | Select-Object -Skip $KeepDaily
$weeks = @{}
foreach ($file in $older) {
    $date = [datetime]::ParseExact($file.Name.Substring(9, 10), 'yyyy-MM-dd', $null)
    $week = '{0}-{1}' -f $date.Year, [System.Globalization.CultureInfo]::InvariantCulture.Calendar.GetWeekOfYear(
        $date, [System.Globalization.CalendarWeekRule]::FirstFourDayWeek, [DayOfWeek]::Monday)
    if (-not $weeks.ContainsKey($week) -and $weeks.Count -lt $KeepWeekly) {
        $weeks[$week] = $true
        $keep += $file
    }
}
foreach ($file in $all) {
    if ($keep.FullName -notcontains $file.FullName) {
        Remove-Item $file.FullName
        Write-Log "Pruned $($file.Name)"
    }
}
