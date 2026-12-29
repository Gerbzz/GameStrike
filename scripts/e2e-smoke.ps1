# Full deterministic end-to-end smoke test suite for GameStrike.
# Runs: (1) UI unit & contract tests, (2) Real headless Chromium interactive UI E2E suite,
# (3) Real compiled CLI + isolated gamestrike-player.exe save-persistence & cover/store round-trips,
# (4) Real gamestrike-launcher.exe WebView2 captures (1250x800 + 880x620 + modals + empty),
# (5) Real gamestrike-desktop.exe native wgpu verification (Games + Music, rejecting dead routes).
param(
    [string]$BinDir = 'C:\Dev\cargo-target\impeccable-GameStrike\release',
    [string]$PythonExe = 'C:\Program Files\Blender Foundation\Blender 5.3\5.3\python\bin\python.exe',
    [switch]$UpdateDocsScreenshots
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location $repoRoot

Write-Host '=== [1/5] UI syntax checks & Node unit/contract tests ==='
Get-ChildItem ui\*.js, ui\*.cjs, scripts\*.cjs | ForEach-Object {
    & node --check $_.FullName
    if ($LASTEXITCODE -ne 0) { throw "JavaScript syntax check failed: $($_.FullName)" }
}
$uiTests = @(Get-ChildItem ui\*.test.cjs | ForEach-Object { $_.FullName })
& node --test @uiTests
if ($LASTEXITCODE -ne 0) { throw "UI unit tests failed with exit code $LASTEXITCODE" }

Write-Host '=== [2/5] Interactive headless-browser UI E2E smoke test ==='
& node scripts/e2e-ui-smoke.cjs
if ($LASTEXITCODE -ne 0) { throw "Interactive browser E2E smoke test failed with exit code $LASTEXITCODE" }

Write-Host '=== [3/5] Real CLI + isolated gamestrike-player.exe round-trip ==='
$cli = Join-Path $BinDir 'gamestrike.exe'
$player = Join-Path $BinDir 'gamestrike-player.exe'
$launcher = Join-Path $BinDir 'gamestrike-launcher.exe'
$desktop = Join-Path $BinDir 'gamestrike-desktop.exe'
foreach ($exe in @($cli, $player, $launcher, $desktop)) {
    if (-not (Test-Path -LiteralPath $exe)) { throw "Missing compiled binary: $exe" }
}

if (Test-Path -LiteralPath $PythonExe) {
    & $PythonExe scripts/verify_branding.py --root . --exe $launcher | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Branding / PE icon check failed for gamestrike-launcher.exe' }
    & $PythonExe scripts/verify_branding.py --root . --exe $desktop | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Branding / PE icon check failed for gamestrike-desktop.exe' }
    Write-Host 'OK verify_branding.py passed for launcher & desktop PE icons'
}

$work = Join-Path ([IO.Path]::GetTempPath()) ("gamestrike-e2e-" + [guid]::NewGuid().ToString('N'))
$smokeLib = Join-Path $work 'smoke-lib'
$visualLib = Join-Path $work 'visual-lib'
$emptyLib = Join-Path $work 'empty-lib'
$fixtures = Join-Path $work 'fixtures'
$shots = Join-Path $work 'shots'
New-Item -ItemType Directory -Force -Path $smokeLib, $visualLib, $emptyLib, $fixtures, $shots | Out-Null

try {
    # Save-persistence + reset-saves + keep-saves re-import round-trip with real gamestrike-player.exe
    $saveFile = Join-Path $fixtures 'Save Counter (Synthetic Test).html'
    Copy-Item -LiteralPath (Join-Path $repoRoot 'fixtures/save-counter.html') -Destination $saveFile
    & $cli --library $smokeLib import $saveFile | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'CLI import of save-counter.html failed' }
    $smokeId = ((& $cli --library $smokeLib list) -split "`t")[0]

    foreach ($launch in 1, 2) {
        $out = & $player --library $smokeLib --id $smokeId --smoke
        if ($LASTEXITCODE -ne 0) { throw "gamestrike-player smoke launch $launch failed" }
        if ($out -notcontains "GameStrike fixture launch $launch") {
            throw "Expected 'GameStrike fixture launch $launch' in player output: $($out -join ' | ')"
        }
        Write-Host "OK gamestrike-player offline launch ${launch}: persistence verified"
    }

    # Cover pick -> replace -> undo -> reset round-trip
    $coverPng = Join-Path $fixtures 'test-cover.png'
    $coverPng2 = Join-Path $fixtures 'test-cover-2.png'
    & node scripts/make-test-cover.cjs $coverPng 140
    if ($LASTEXITCODE -ne 0) { throw 'make-test-cover 1 failed' }
    & node scripts/make-test-cover.cjs $coverPng2 220
    if ($LASTEXITCODE -ne 0) { throw 'make-test-cover 2 failed' }
    & $cli --library $smokeLib set-cover $smokeId $coverPng | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'set-cover 1 failed' }
    & $cli --library $smokeLib set-cover $smokeId $coverPng2 | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'set-cover 2 failed' }
    $listCustom = (& $cli --library $smokeLib list) -join "`n"
    if ($listCustom -notmatch 'cover: custom') { throw "Expected cover: custom in: $listCustom" }
    & $cli --library $smokeLib undo-cover $smokeId | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'undo-cover failed' }
    & $cli --library $smokeLib reset-cover $smokeId | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'reset-cover failed' }
    Write-Host 'OK cover set -> replace -> undo -> reset round-trip verified'

    # Remove with --keep-saves, re-import restores counter -> launch 3!
    & $cli --library $smokeLib remove $smokeId --keep-saves | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'remove --keep-saves failed' }
    & $cli --library $smokeLib import $saveFile | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 're-import failed' }
    $smokeId2 = ((& $cli --library $smokeLib list) -split "`t")[0]
    $out3 = & $player --library $smokeLib --id $smokeId2 --smoke
    if ($LASTEXITCODE -ne 0 -or $out3 -notcontains 'GameStrike fixture launch 3') {
        throw "Re-imported game did not restore retained saves: $($out3 -join ' | ')"
    }
    Write-Host 'OK retain-saves remove + re-import + launch 3 verified'

    & $cli --library $smokeLib reset-saves $smokeId2 | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'reset-saves failed' }
    $outReset = & $player --library $smokeLib --id $smokeId2 --smoke
    if ($LASTEXITCODE -ne 0 -or $outReset -notcontains 'GameStrike fixture launch 1') {
        throw "reset-saves did not clear counter back to 1: $($outReset -join ' | ')"
    }
    Write-Host 'OK reset-saves verified'

    Write-Host '=== [4/5] Real gamestrike-launcher.exe WebView2 captures & studio-2d assertion ==='
    New-Item -ItemType File -Force -Path (Join-Path $visualLib 'SYNTHETIC-TEST-LIBRARY') | Out-Null
    New-Item -ItemType File -Force -Path (Join-Path $emptyLib 'SYNTHETIC-TEST-LIBRARY') | Out-Null

    foreach ($title in @('Orbit Garden', 'Pixel Harbor', 'Lantern Maze', 'Comet Courier', 'Tiny Tactics', 'The Long Voyage of the Lantern Keepers')) {
        $f = Join-Path $fixtures "$title.html"
        [IO.File]::WriteAllText($f, "<!doctype html><title>$title</title><h1>$title</h1>")
        & $cli --library $visualLib import $f | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "Import failed: $title" }
    }
    function Get-GameId([string]$Title) {
        $line = (& $cli --library $visualLib list) | Where-Object { $_ -like "*$Title*" } | Select-Object -First 1
        ($line -split "`t")[0]
    }
    & $cli --library $visualLib set-source (Get-GameId 'Orbit Garden') 'itch.io' | Out-Null
    & $cli --library $visualLib set-source (Get-GameId 'Pixel Harbor') 'itch.io' | Out-Null
    & $cli --library $visualLib set-source (Get-GameId 'Lantern Maze') 'Newgrounds' | Out-Null
    & $cli --library $visualLib favorite (Get-GameId 'Orbit Garden') on | Out-Null
    & $cli --library $visualLib favorite (Get-GameId 'Comet Courier') on | Out-Null
    $customCover = Join-Path $fixtures 'pixel-harbor-cover.png'
    & node scripts/make-test-cover.cjs $customCover 125
    & $cli --library $visualLib set-cover (Get-GameId 'Pixel Harbor') $customCover | Out-Null

    $iconDir = Join-Path $fixtures 'signal-tower'
    New-Item -ItemType Directory -Force -Path $iconDir | Out-Null
    [IO.File]::WriteAllText((Join-Path $iconDir 'index.html'), '<!doctype html><title>Signal Tower</title><h1>Signal Tower</h1>')
    & node scripts/make-test-cover.cjs (Join-Path $iconDir 'icon.png') 280
    $iconZip = Join-Path $fixtures 'Signal Tower.zip'
    & node scripts/make-test-zip.cjs $iconZip (Join-Path $iconDir 'index.html') (Join-Path $iconDir 'icon.png')
    & $cli --library $visualLib import $iconZip | Out-Null

    $storeFixtures = Join-Path $work 'store-fixtures'
    & node scripts/make-store-fixtures.cjs $storeFixtures
    if ($LASTEXITCODE -ne 0) { throw 'make-store-fixtures failed' }
    & $cli --library $visualLib refresh-stores --fixtures $storeFixtures | Out-Null
    & $cli --library $visualLib add-program (Join-Path $storeFixtures 'programs/Synthetic Tool.exe') | Out-Null

    $env:GAMESTRIKE_CAPTURE_STORES = $storeFixtures
    Add-Type -AssemblyName System.Drawing

    function Capture-LauncherShot([string]$Lib, [string]$Name, [string[]]$ExtraArgs) {
        $png = Join-Path $shots "$Name.png"
        $out = Join-Path $shots "$Name.out.txt"
        $err = Join-Path $shots "$Name.err.txt"
        $argsList = @('--library', $Lib, '--capture-preview', $png) + $ExtraArgs
        $quotedArgs = @($argsList | ForEach-Object { if ($_ -match '\s') { '"' + $_ + '"' } else { $_ } })
        $proc = Start-Process -FilePath $launcher -ArgumentList $quotedArgs -PassThru -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err
        $null = $proc.Handle
        try {
            if (-not $proc.WaitForExit(35000)) {
                Stop-Process -Id $proc.Id -Force
                throw "Launcher capture timed out: $Name"
            }
            $proc.WaitForExit()
            if ($proc.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $png)) {
                $errText = (Get-Content -LiteralPath $out, $err -ErrorAction SilentlyContinue) -join "`n"
                throw "Launcher capture failed ($Name, exit $($proc.ExitCode)): $errText"
            }
        } finally {
            $proc.Dispose()
        }
        $stdoutText = (Get-Content -LiteralPath $out -ErrorAction SilentlyContinue) -join "`n"
        if ($stdoutText -match 'webgl') {
            throw "Dead WebGL renderer detected in $Name stdout: $stdoutText"
        }
        $bmp = [System.Drawing.Bitmap]::new($png)
        try {
            if ($bmp.Width -lt 880 -or $bmp.Height -lt 620) {
                throw "Captured image $Name too small: $($bmp.Width)x$($bmp.Height)"
            }
            Write-Host "OK launcher capture $Name ($($bmp.Width)x$($bmp.Height)) [$($stdoutText.Trim())]"
        } finally {
            $bmp.Dispose()
        }
        return $png
    }

    $shotMap = @{}
    $shotMap['library'] = Capture-LauncherShot $visualLib 'library' @()
    $shotMap['list'] = Capture-LauncherShot $visualLib 'list' @('--capture-view', 'list')
    $shotMap['light'] = Capture-LauncherShot $visualLib 'light' @('--capture-view', 'light')
    $shotMap['detail'] = Capture-LauncherShot $visualLib 'detail' @('--capture-view', 'detail')
    $shotMap['saves'] = Capture-LauncherShot $visualLib 'saves' @('--capture-view', 'saves')
    $shotMap['store-settings'] = Capture-LauncherShot $visualLib 'store-settings' @('--capture-view', 'store-settings')
    $shotMap['network-dialog'] = Capture-LauncherShot $visualLib 'network-dialog' @('--capture-view', 'launch')
    $shotMap['settings'] = Capture-LauncherShot $visualLib 'settings' @('--capture-view', 'settings')
    $shotMap['shortcuts'] = Capture-LauncherShot $visualLib 'shortcuts' @('--capture-view', 'shortcuts')
    $shotMap['minimum-880x620'] = Capture-LauncherShot $visualLib 'minimum-880x620' @('--window-size', '880', '620')
    $shotMap['detail-880x620'] = Capture-LauncherShot $visualLib 'detail-880x620' @('--capture-view', 'detail', '--window-size', '880', '620')

    $emptyStores = Join-Path $work 'empty-stores'
    New-Item -ItemType Directory -Force -Path $emptyStores | Out-Null
    $env:GAMESTRIKE_CAPTURE_STORES = $emptyStores
    $shotMap['empty-library'] = Capture-LauncherShot $emptyLib 'empty-library' @()
    Remove-Item Env:GAMESTRIKE_CAPTURE_STORES -ErrorAction SilentlyContinue

    Write-Host '=== [5/5] Real gamestrike-desktop.exe native route & dead-tab sweep ==='
    function Invoke-Desktop([string[]]$ArgList, [int]$TimeoutMs = 35000) {
        $quoted = @($ArgList | ForEach-Object { if ($_ -match '\s') { '"' + $_ + '"' } else { $_ } })
        $out = Join-Path $shots ("desktop-" + [guid]::NewGuid().ToString('N') + '.out.txt')
        $err = Join-Path $shots ("desktop-" + [guid]::NewGuid().ToString('N') + '.err.txt')
        $proc = Start-Process -FilePath $desktop -ArgumentList $quoted -PassThru -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err
        $null = $proc.Handle
        try {
            if (-not $proc.WaitForExit($TimeoutMs)) {
                Stop-Process -Id $proc.Id -Force
                throw "gamestrike-desktop timed out ($($ArgList -join ' '))"
            }
            $proc.WaitForExit()
            $code = $proc.ExitCode
            $text = (Get-Content -LiteralPath $out, $err -ErrorAction SilentlyContinue) -join "`n"
            return [pscustomobject]@{ ExitCode = $code; Output = $text }
        } finally {
            $proc.Dispose()
        }
    }

    # Verify dead SOUNDBOARD and VOICE routes are completely rejected
    foreach ($deadRoute in @('soundboard', 'voice')) {
        $deadPng = Join-Path $shots "dead-$deadRoute.png"
        $res = Invoke-Desktop @('--synthetic-library', '--capture-native', $deadPng, '--capture-section', $deadRoute) 15000
        if ($res.ExitCode -eq 0 -or (Test-Path -LiteralPath $deadPng)) {
            throw "Dead native route '$deadRoute' was unexpectedly accepted! (exit=$($res.ExitCode), out=$($res.Output))"
        }
        Write-Host "OK gamestrike-desktop rejected removed dead route '$deadRoute' (exit=$($res.ExitCode))"
    }

    # Capture real native Games and Music routes
    foreach ($sec in @('games', 'music')) {
        $nativePng = Join-Path $shots "native-$sec.png"
        $res = Invoke-Desktop @('--synthetic-library', '--capture-native', $nativePng, '--capture-section', $sec, '--width', '1250', '--height', '800', '--skip-boot') 45000
        if ($res.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $nativePng)) {
            throw "gamestrike-desktop native capture failed for section '$sec' (exit=$($res.ExitCode)): $($res.Output)"
        }
        $meta = Get-Content -LiteralPath ([IO.Path]::ChangeExtension($nativePng, 'json')) -Raw | ConvertFrom-Json
        if ($meta.section -ne $sec) { throw "Unexpected native section metadata: $($meta.section)" }
        Write-Host "OK gamestrike-desktop native capture '$sec' ($($meta.width)x$($meta.height), renderer=$($meta.renderer))"
        $shotMap["native-$sec"] = $nativePng
    }

    if ($UpdateDocsScreenshots) {
        $docsShots = Join-Path $repoRoot 'docs\screenshots'
        $docsAssets = Join-Path $repoRoot 'docs\assets'
        New-Item -ItemType Directory -Force -Path $docsShots, $docsAssets | Out-Null

        # Remove obsolete pre-modernization screenshots so docs/screenshots/ stays 100% fresh
        foreach ($stale in @(
            'about.png', 'add-menu.png', 'boot.png', 'filters.png', 'focus.png', 'green.png',
            'moving.png', 'native-pwds-library-bb37eba.png', 'native-pwds-startup-bb37eba.png',
            'search.png', 'store-detail.png', 'stores.png', 'style-blades.png',
            'style-original-games.png', 'style-original.png', 'style-pwds.png'
        )) {
            $stalePath = Join-Path $docsShots $stale
            if (Test-Path -LiteralPath $stalePath) { Remove-Item -LiteralPath $stalePath -Force }
        }

        Copy-Item -Force $shotMap['library'] (Join-Path $docsShots 'library.png')
        Copy-Item -Force $shotMap['list'] (Join-Path $docsShots 'list.png')
        Copy-Item -Force $shotMap['light'] (Join-Path $docsShots 'light.png')
        Copy-Item -Force $shotMap['detail'] (Join-Path $docsShots 'detail.png')
        Copy-Item -Force $shotMap['saves'] (Join-Path $docsShots 'saves.png')
        Copy-Item -Force $shotMap['store-settings'] (Join-Path $docsShots 'store-settings.png')
        Copy-Item -Force $shotMap['network-dialog'] (Join-Path $docsShots 'network-dialog.png')
        Copy-Item -Force $shotMap['settings'] (Join-Path $docsShots 'settings.png')
        Copy-Item -Force $shotMap['shortcuts'] (Join-Path $docsShots 'shortcuts.png')
        Copy-Item -Force $shotMap['minimum-880x620'] (Join-Path $docsShots 'minimum-880x620.png')
        Copy-Item -Force $shotMap['detail-880x620'] (Join-Path $docsShots 'detail-880x620.png')
        Copy-Item -Force $shotMap['empty-library'] (Join-Path $docsShots 'empty-library.png')
        Copy-Item -Force $shotMap['native-games'] (Join-Path $docsShots 'native-games.png')
        Copy-Item -Force $shotMap['native-music'] (Join-Path $docsShots 'native-music.png')

        # Refresh GitHub Pages & README assets so zero pre-modernization screenshots remain!
        Copy-Item -Force $shotMap['library'] (Join-Path $docsAssets 'gamestrike-library.png')
        Copy-Item -Force $shotMap['detail'] (Join-Path $docsAssets 'gamestrike-detail.png')
        Copy-Item -Force $shotMap['store-settings'] (Join-Path $docsAssets 'gamestrike-stores.png')
        Copy-Item -Force $shotMap['network-dialog'] (Join-Path $docsAssets 'gamestrike-network-consent.png')
        Copy-Item -Force $shotMap['saves'] (Join-Path $docsAssets 'gamestrike-saves.png')
        Copy-Item -Force $shotMap['native-games'] (Join-Path $docsAssets 'gamestrike-native-library.png')
        Write-Host 'OK updated docs/screenshots/ and docs/assets/ with fresh live captures'
    }

    Write-Host '=== ALL 5 GAMESTRIKE E2E SMOKE STAGES PASSED ==='
} finally {
    Remove-Item Env:GAMESTRIKE_CAPTURE_STORES -ErrorAction SilentlyContinue
    Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
}
