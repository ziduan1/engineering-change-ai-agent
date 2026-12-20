<#
  Windows PowerShell 5.1 一键部署与启动脚本（高兼容版）
  特性：
  1. 自动避开 Windows 10/11 的假 Python 占位符 (WindowsApps\python.exe)
  2. 支持内置预构建前端 (frontend\dist)，新电脑仅需 Python 3.10+ 即可免装 Node.js 秒启动
  3. 自动校验并自愈 Python 虚拟环境依赖（断电/中途关闭后再次运行可自动修复，正常情况 2 秒秒开）
  4. 自动避让被占用端口，完整记录 logs\backend_stderr.log，失败时直接打印报错绝不静默闪退
#>
[CmdletBinding()]
param(
    [int]$BackendPort = 0,
    [int]$FrontendPort = 0,
    [switch]$NoBrowser,
    [switch]$AutoSetup,
    [switch]$DevMode
)

$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$BackendDir = Join-Path $ProjectRoot 'backend'
$FrontendDir = Join-Path $ProjectRoot 'frontend'
$FrontendDistIndex = Join-Path $FrontendDir 'dist\index.html'
$LogsDir = Join-Path $ProjectRoot 'logs'
$BackendProcess = $null
$FrontendProcess = $null

function Test-PortAvailable {
    param([int]$Port)
    $listener = $null
    try {
        $listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)
        $listener.Start()
        return $true
    }
    catch {
        return $false
    }
    finally {
        if ($null -ne $listener) {
            $listener.Stop()
        }
    }
}

function Select-AvailablePort {
    param(
        [int]$Requested,
        [int]$DefaultPort,
        [int]$FallbackStart,
        [int]$FallbackEnd
    )
    if ($Requested -gt 0 -and (Test-PortAvailable $Requested)) {
        return $Requested
    }
    if ($Requested -gt 0) {
        Write-Warning "指定端口 $Requested 已被占用，正在自动顺延寻找可用端口..."
    }
    if ($Requested -le 0 -and (Test-PortAvailable $DefaultPort)) {
        return $DefaultPort
    }
    if ($Requested -le 0) {
        Write-Warning "默认端口 $DefaultPort 已被占用，正在自动顺延寻找可用端口..."
    }
    for ($port = $FallbackStart; $port -le $FallbackEnd; $port++) {
        if (Test-PortAvailable $port) {
            return $port
        }
    }
    throw "未找到可用端口，请检查 $FallbackStart 到 $FallbackEnd 的端口占用情况。"
}

function Stop-StartedProcesses {
    if ($null -ne $FrontendProcess -and -not $FrontendProcess.HasExited) {
        & taskkill.exe /PID $FrontendProcess.Id /T /F *> $null
    }
    if ($null -ne $BackendProcess -and -not $BackendProcess.HasExited) {
        & taskkill.exe /PID $BackendProcess.Id /T /F *> $null
    }
}

function Test-RealPython {
    param(
        [string]$ExePath,
        [string[]]$PrefixArgs = @()
    )
    if ([string]::IsNullOrWhiteSpace($ExePath)) { return $false }
    if (-not (Test-Path -LiteralPath $ExePath)) { return $false }
    # 坚决排除 Windows 10/11 自带的 Microsoft Store 假占位符，避免弹窗卡死
    if ($ExePath -match '\\WindowsApps\\') { return $false }
    try {
        $pyArgs = @()
        if ($PrefixArgs.Count -gt 0) { $pyArgs += $PrefixArgs }
        $pyArgs += @('-c', 'import sys; print(str(sys.version_info.major) + "." + str(sys.version_info.minor))')
        $prevErr = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        $out = & $ExePath @pyArgs 2>$null
        $code = $LASTEXITCODE
        $ErrorActionPreference = $prevErr
        if ($code -ne 0 -or [string]::IsNullOrWhiteSpace(($out | Out-String))) { return $false }
        $verText = (($out | Out-String).Trim() -split "`r?`n")[-1].Trim()
        if ($verText -match '^(\d+)\.(\d+)$') {
            $major = [int]$Matches[1]
            $minor = [int]$Matches[2]
            return ($major -eq 3 -and $minor -ge 10)
        }
        return $false
    }
    catch {
        return $false
    }
}

function Find-SystemPython {
    $candidates = @()

    # 1. PATH 中的所有 python.exe（自动过滤 WindowsApps 假占位符）
    $pathPythons = Get-Command python.exe -All -ErrorAction SilentlyContinue
    foreach ($cmd in $pathPythons) {
        if ($cmd.Source -and $cmd.Source -notmatch '\\WindowsApps\\') {
            $candidates += @{ Exe = $cmd.Source; PrefixArgs = @() }
        }
    }

    # 2. Windows 官方 Python 启动器 py.exe -3
    $pyLauncher = Get-Command py.exe -ErrorAction SilentlyContinue
    if ($null -ne $pyLauncher -and $pyLauncher.Source) {
        $candidates += @{ Exe = $pyLauncher.Source; PrefixArgs = @('-3') }
    }

    # 3. 常见安装位置兜底扫描（全部通过系统环境变量解析）
    $programFiles = [Environment]::GetFolderPath('ProgramFiles')
    $programFilesX86 = [Environment]::GetFolderPath('ProgramFilesX86')
    $programData = [Environment]::GetFolderPath('CommonApplicationData')
    $globs = @(
        (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python3*\python.exe'),
        (Join-Path $programFiles 'Python3*\python.exe'),
        (Join-Path $env:USERPROFILE 'anaconda3\python.exe'),
        (Join-Path $env:USERPROFILE 'miniconda3\python.exe'),
        (Join-Path $programData 'anaconda3\python.exe'),
        (Join-Path $programData 'miniconda3\python.exe')
    )
    foreach ($pattern in $globs) {
        $found = Get-ChildItem -Path $pattern -ErrorAction SilentlyContinue | Sort-Object FullName -Descending
        foreach ($item in $found) {
            $candidates += @{ Exe = $item.FullName; PrefixArgs = @() }
        }
    }

    $seen = @{}
    foreach ($cand in $candidates) {
        $key = ($cand.Exe.ToLower() + '|' + ($cand.PrefixArgs -join ' '))
        if ($seen.ContainsKey($key)) { continue }
        $seen[$key] = $true
        if (Test-RealPython -ExePath $cand.Exe -PrefixArgs $cand.PrefixArgs) {
            return $cand
        }
    }
    return $null
}

function Test-BackendDepsReady {
    param([string]$PythonExe)
    if ([string]::IsNullOrWhiteSpace($PythonExe) -or -not (Test-Path -LiteralPath $PythonExe)) {
        return $false
    }
    try {
        $prevErr = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        & $PythonExe -c "import fastapi, uvicorn, pydantic, httpx, pypdf, docx, dotenv, pptx, openpyxl" *> $null
        $code = $LASTEXITCODE
        $ErrorActionPreference = $prevErr
        return ($code -eq 0)
    }
    catch {
        return $false
    }
}

function Ensure-BackendEnvironment {
    Write-Host '[2/4] 检查后端 Python 运行环境...' -ForegroundColor Cyan

    $venvCandidates = @(
        (Join-Path $BackendDir '.venv313\Scripts\python.exe'),
        (Join-Path $BackendDir '.venv\Scripts\python.exe')
    )
    $existingVenv = $venvCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1

    if ($existingVenv -and (Test-BackendDepsReady -PythonExe $existingVenv)) {
        Write-Host "      已检测到就绪的虚拟环境：$existingVenv（跳过安装，秒级启动）" -ForegroundColor Green
        return $existingVenv
    }

    if (-not $AutoSetup) {
        if ($existingVenv) {
            throw "检测到虚拟环境依赖不完整，请运行 .\start.ps1 -AutoSetup 或双击 [双击一键部署并启动.bat] 自动修复。"
        }
        throw "未找到后端虚拟环境，请运行 .\start.ps1 -AutoSetup 或双击 [双击一键部署并启动.bat] 自动初始化。"
    }

    $targetVenvDir = Join-Path $BackendDir '.venv'
    $venvPython = if ($existingVenv) { $existingVenv } else { Join-Path $targetVenvDir 'Scripts\python.exe' }

    if ((Test-Path -LiteralPath $venvPython) -and -not (Test-RealPython -ExePath $venvPython)) {
        Write-Warning '检测到已有虚拟环境已损坏或跨机路径失效，正在自动清理并重建 backend\.venv ...'
        Remove-Item -LiteralPath (Split-Path -Parent (Split-Path -Parent $venvPython)) -Recurse -Force -ErrorAction SilentlyContinue
        $venvPython = Join-Path $targetVenvDir 'Scripts\python.exe'
    }

    if (-not (Test-Path -LiteralPath $venvPython)) {
        $sysPy = Find-SystemPython
        if ($null -ne $sysPy) {
            Write-Host "      检测到系统 Python：$($sysPy.Exe)" -ForegroundColor Gray
            Write-Host '      首次部署：正在创建隔离虚拟环境 backend\.venv ...' -ForegroundColor Cyan
            $createArgs = @()
            if ($sysPy.PrefixArgs.Count -gt 0) { $createArgs += $sysPy.PrefixArgs }
            $createArgs += @('-m', 'venv', $targetVenvDir)
            & $sysPy.Exe @createArgs
            if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $venvPython)) {
                throw "创建 Python 虚拟环境失败，请确认本机 Python 3.10+ 安装完整。"
            }
        }
        else {
            $uvCmd = Get-Command uv.exe -ErrorAction SilentlyContinue
            if ($null -ne $uvCmd) {
                Write-Host '      未找到系统 Python，正在使用 uv 自动配置 Python 3.12 虚拟环境...' -ForegroundColor Cyan
                & $uvCmd.Source venv $targetVenvDir --python 3.12 --seed
                if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $venvPython)) {
                    throw "uv 自动创建虚拟环境失败，请手动安装 Python 3.12（勾选 Add python.exe to PATH）。"
                }
            }
            else {
                throw @"
未在本机检测到可用的 Python 3.10+ 环境！
（注意：系统自带的 WindowsApps\python.exe 只是应用商店空占位符，无法运行项目）

解决步骤：
  1. 下载并安装 Python 3.12：https://www.python.org/downloads/
  2. 安装界面底部务必勾选 [Add python.exe to PATH]
  3. 安装完成后，重新双击 [双击一键部署并启动.bat] 即可自动完成部署！
"@
            }
        }
    }
    else {
        Write-Host '      检测到虚拟环境依赖未安装完整，正在自动补齐依赖...' -ForegroundColor Yellow
    }

    $reqFile = Join-Path $BackendDir 'requirements.txt'
    Write-Host '      正在安装后端依赖包（共 11 个轻量包，首次约需 20~60 秒）...' -ForegroundColor Cyan
    $prevErr = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $pipCode = 1
    $uvInstaller = Get-Command uv.exe -ErrorAction SilentlyContinue
    if ($null -ne $uvInstaller) {
        & $uvInstaller.Source pip install --python $venvPython -r $reqFile -i https://pypi.tuna.tsinghua.edu.cn/simple
        $pipCode = $LASTEXITCODE
    }
    if ($pipCode -ne 0) {
        & $venvPython -m pip --version *> $null
        if ($LASTEXITCODE -ne 0) { & $venvPython -m ensurepip --upgrade *> $null }
        & $venvPython -m pip install -r $reqFile -i https://pypi.tuna.tsinghua.edu.cn/simple --trusted-host pypi.tuna.tsinghua.edu.cn
        $pipCode = $LASTEXITCODE
    }
    if ($pipCode -ne 0) {
        Write-Warning '清华镜像安装失败，正在尝试官方 PyPI 源重试...'
        & $venvPython -m pip install -r $reqFile
        $pipCode = $LASTEXITCODE
    }
    $ErrorActionPreference = $prevErr

    if ($pipCode -ne 0 -or -not (Test-BackendDepsReady -PythonExe $venvPython)) {
        throw "后端依赖安装失败。请检查网络连接后重试，或手动执行：`"$venvPython`" -m pip install -r `"$reqFile`""
    }
    Write-Host '      后端依赖安装完成！' -ForegroundColor Green
    return $venvPython
}

function Find-NpmExecutable {
    $npmCmd = Get-Command npm.cmd -ErrorAction SilentlyContinue
    if ($null -ne $npmCmd -and $npmCmd.Source) { return $npmCmd.Source }
    $programFiles = [Environment]::GetFolderPath('ProgramFiles')
    $programFilesX86 = [Environment]::GetFolderPath('ProgramFilesX86')
    foreach ($candidate in @(
        (Join-Path $programFiles 'nodejs\npm.cmd'),
        (Join-Path $programFilesX86 'nodejs\npm.cmd')
    )) {
        if (Test-Path -LiteralPath $candidate) {
            $nodeDir = Split-Path -Parent $candidate
            if ($env:PATH -notlike "*$nodeDir*") { $env:PATH = "$nodeDir;$env:PATH" }
            return $candidate
        }
    }
    return $null
}

function Show-LogTail {
    param([string]$Label, [string]$Path)
    if (Test-Path -LiteralPath $Path) {
        $text = Get-Content -LiteralPath $Path -Tail 30 -ErrorAction SilentlyContinue
        if ($text) {
            Write-Host "----- $Label ($Path) -----" -ForegroundColor Yellow
            $text | ForEach-Object { Write-Host $_ -ForegroundColor Red }
        }
    }
}

try {
    Write-Host '[1/4] 检查项目目录与配置文件...' -ForegroundColor Cyan
    if (-not (Test-Path -LiteralPath (Join-Path $BackendDir 'app\main.py'))) {
        throw '项目文件不完整（缺少 backend\app\main.py）。请先完整解压整个压缩包后再运行脚本！'
    }

    $envFile = Join-Path $ProjectRoot '.env'
    $envExample = Join-Path $ProjectRoot '.env.example'
    if (-not (Test-Path -LiteralPath $envFile) -and (Test-Path -LiteralPath $envExample)) {
        Copy-Item -LiteralPath $envExample -Destination $envFile
        Write-Host '      已自动生成 .env（默认本地通用引擎，可随时填入 LLM_API_KEY 切换在线大模型）。' -ForegroundColor Gray
    }
    if (-not (Test-Path -LiteralPath $LogsDir)) {
        New-Item -ItemType Directory -Path $LogsDir -Force | Out-Null
    }

    $PythonPath = Ensure-BackendEnvironment

    $UseBuiltinFrontend = (-not $DevMode) -and (Test-Path -LiteralPath $FrontendDistIndex)

    Write-Host '[3/4] 正在启动服务并检查健康状态...' -ForegroundColor Cyan
    $BackendPort = Select-AvailablePort -Requested $BackendPort -DefaultPort 8000 -FallbackStart 18000 -FallbackEnd 18020

    $backendOutLog = Join-Path $LogsDir 'backend_stdout.log'
    $backendErrLog = Join-Path $LogsDir 'backend_stderr.log'
    Remove-Item -LiteralPath $backendOutLog, $backendErrLog -Force -ErrorAction SilentlyContinue

    # 工作目录直接设为 backend，彻底避免 --app-dir 中包含中文或空格导致的转义问题
    $backendArguments = @('-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', [string]$BackendPort)
    $BackendProcess = Start-Process -FilePath $PythonPath -ArgumentList $backendArguments -WorkingDirectory $BackendDir -RedirectStandardOutput $backendOutLog -RedirectStandardError $backendErrLog -PassThru -WindowStyle Hidden

    $healthUrl = "http://127.0.0.1:$BackendPort/api/health"
    $health = $null
    for ($attempt = 1; $attempt -le 40; $attempt++) {
        Start-Sleep -Milliseconds 500
        try {
            $health = Invoke-RestMethod -Uri $healthUrl -Method Get -TimeoutSec 3
            break
        }
        catch {
            if ($BackendProcess.HasExited) {
                Show-LogTail -Label '后端错误日志' -Path $backendErrLog
                Show-LogTail -Label '后端输出日志' -Path $backendOutLog
                throw 'FastAPI 后端进程启动后异常退出，请查看上方日志定位原因。'
            }
        }
    }
    if ($null -eq $health) {
        Show-LogTail -Label '后端错误日志' -Path $backendErrLog
        throw "后端健康检查超时（20 秒内未响应 $healthUrl）。"
    }

    $engineLabel = if ($health.engine_mode -eq 'llm') { 'LLM 智能引擎' } else { '本地通用引擎' }
    $appUrl = "http://127.0.0.1:$BackendPort/"
    $modeLabel = '内置一体化展示模式（免 Node.js，单端口秒启动）'

    if (-not $UseBuiltinFrontend) {
        $npmExe = Find-NpmExecutable
        if ([string]::IsNullOrWhiteSpace($npmExe)) {
            throw '未找到预构建前端 dist 且未检测到 Node.js / npm。请安装 Node.js 18+ 后重试。'
        }
        $nodeModules = Join-Path $FrontendDir 'node_modules'
        if (-not (Test-Path -LiteralPath $nodeModules)) {
            if (-not $AutoSetup) {
                throw '未找到 frontend\node_modules，请运行 .\start.ps1 -AutoSetup -DevMode。'
            }
            Write-Host '      开发模式：正在安装前端依赖（npm install）...' -ForegroundColor Cyan
            Push-Location $FrontendDir
            try {
                $prevErr = $ErrorActionPreference
                $ErrorActionPreference = 'Continue'
                & $npmExe install --registry=https://registry.npmmirror.com
                if ($LASTEXITCODE -ne 0) { & $npmExe install }
                $npmCode = $LASTEXITCODE
                $ErrorActionPreference = $prevErr
                if ($npmCode -ne 0) { throw '安装前端依赖失败，请检查网络连接。' }
            }
            finally {
                Pop-Location
            }
        }

        $FrontendPort = Select-AvailablePort -Requested $FrontendPort -DefaultPort 5173 -FallbackStart 5174 -FallbackEnd 5193
        $frontendOutLog = Join-Path $LogsDir 'frontend_stdout.log'
        $frontendErrLog = Join-Path $LogsDir 'frontend_stderr.log'
        Remove-Item -LiteralPath $frontendOutLog, $frontendErrLog -Force -ErrorAction SilentlyContinue

        $env:VITE_API_TARGET = "http://127.0.0.1:$BackendPort"
        $FrontendProcess = Start-Process -FilePath $npmExe -ArgumentList @('run', 'dev', '--', '--host', '127.0.0.1', '--port', [string]$FrontendPort) -WorkingDirectory $FrontendDir -RedirectStandardOutput $frontendOutLog -RedirectStandardError $frontendErrLog -PassThru -WindowStyle Hidden

        $appUrl = "http://127.0.0.1:$FrontendPort/"
        $modeLabel = 'Vite 开发热重载模式'
        $frontendReady = $false
        for ($attempt = 1; $attempt -le 40; $attempt++) {
            Start-Sleep -Milliseconds 500
            try {
                $response = Invoke-WebRequest -Uri $appUrl -Method Head -TimeoutSec 3 -UseBasicParsing
                if ($response.StatusCode -eq 200) {
                    $frontendReady = $true
                    break
                }
            }
            catch {
                if ($FrontendProcess.HasExited) {
                    Show-LogTail -Label '前端错误日志' -Path $frontendErrLog
                    throw 'Vite 前端开发服务器启动失败，请查看上方日志。'
                }
            }
        }
        if (-not $frontendReady) {
            Show-LogTail -Label '前端错误日志' -Path $frontendErrLog
            throw "前端健康检查超时（$appUrl）。"
        }
    }

    Write-Host ''
    Write-Host '========================================================' -ForegroundColor Cyan
    Write-Host '  [4/4] 从容应队 · 定制智能装备协同 AI Agent（工程评审台最终版）启动成功！' -ForegroundColor Green
    Write-Host "  运行模式     $modeLabel" -ForegroundColor White
    Write-Host "  工作台地址   $appUrl" -ForegroundColor White
    Write-Host "  健康检查     $healthUrl" -ForegroundColor White
    Write-Host "  Swagger文档  http://127.0.0.1:$BackendPort/docs" -ForegroundColor White
    Write-Host "  AI 引擎模式  $engineLabel" -ForegroundColor White
    Write-Host '  提示         请保持本窗口开启；按 Ctrl+C 可安全停止服务' -ForegroundColor Yellow
    Write-Host '========================================================' -ForegroundColor Cyan
    Write-Host ''

    if (-not $NoBrowser) {
        Start-Process $appUrl | Out-Null
    }

    while ($true) {
        Start-Sleep -Seconds 1
        if ($BackendProcess.HasExited) {
            Show-LogTail -Label '后端错误日志' -Path $backendErrLog
            throw '后端服务意外退出，请查看上方日志。'
        }
        if ($null -ne $FrontendProcess -and $FrontendProcess.HasExited) {
            throw '前端开发服务意外退出。'
        }
    }
}
catch {
    Write-Host ''
    Write-Host '================ 启动失败 ================' -ForegroundColor Red
    Write-Host $_.Exception.Message -ForegroundColor Red
    Write-Host '==========================================' -ForegroundColor Red
    exit 1
}
finally {
    Stop-StartedProcesses
}