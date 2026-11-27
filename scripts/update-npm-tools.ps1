$ErrorActionPreference = 'Stop'

$nodeHome = Join-Path $PSScriptRoot '..\tools\node-v26.13.1-win-x64'
$nodeExe = Join-Path $nodeHome 'node.exe'
$npmCli = Join-Path $nodeHome 'node_modules\npm\bin\npm-cli.js'

if (-not (Test-Path -LiteralPath $nodeExe)) {
    throw "Bundled Node executable not found: $nodeExe"
}
if (-not (Test-Path -LiteralPath $npmCli)) {
    throw "Bundled npm CLI not found: $npmCli"
}

$packages = @(
    'brew',
    'math',
    'tsx',
    'glob',
    'uuid',
    'ssh2',
    '@openai/codex',
    '@openai/codex-sdk',
    '@openai/agents',
    '@anthropic-ai/sdk',
    '@anthropic-ai/claude-agent-sdk'
    'protobufjs',
    '@google/genai'
    '@google/adk'
    '@google/adk-devtools'
    '@strands-agents/sdk'
    '@langchain/core'
    '@langchain/langgraph'
    '@mastra/core'
    'ai'
    'llamaindex'
    '@llamaindex/workflow'
)

$env:PATH = "$nodeHome;$env:PATH"
$failedPackages = [System.Collections.Generic.List[string]]::new()


Write-Host "-------------------------------"
foreach ($package in $packages) {
    Write-Host "Checking $package..."
    & $nodeExe $npmCli install --global --prefix $nodeHome $package
    if ($LASTEXITCODE -ne 0) {
        Write-Warning "npm failed to install/update $package (exit code $LASTEXITCODE)."
        $failedPackages.Add($package)
    }
    Write-Host "-------------------------------"
}

#& $nodeExe $npmCli install-scripts ls
#& $nodeExe $npmCli install-scripts approve --all
Write-Host "-------------------------------"

if ($failedPackages.Count -gt 0) {
    throw "Failed to install/update: $($failedPackages -join ', ')"
}
