$ErrorActionPreference = 'Stop'

$nodeHome = Join-Path $PSScriptRoot '../tools/node-v26.13.1-win-x64'
$npmPath = Join-Path $nodeHome '/npm.ps1'
$modulesPath = Join-Path $nodeHome '/node_modules/'

$packages = @(
    'process',
    'brew',
    'math',
    'tsx',
    'glob',
    'uuid',
    'ssh2',
    'vite',
    'vitest',
    'zod',
    'run',
    #'dev',
    'build',
    'sqlite',
    '@types/node',
    '@openai/codex',
    '@openai/codex-sdk',
    '@openai/agents',
    '@anthropic-ai/sdk',
    '@anthropic-ai/claude-agent-sdk',
    'protobufjs',
    '@google/genai',
    '@google/adk',
    '@google/adk-devtools',
    '@strands-agents/sdk',
    '@langchain/core',
    '@langchain/langgraph',
    'elysia',
    'mastra',
    '@mastra/core',
    '@mastra/auth',
    '@mastra/memory',
    '@mastra/libsql',
    '@mastra/elysia',
    '@mastra/mcp',
    '@mastra/mcp-apps-components',
    '@mastra/server',
    #'@mastra/client',
    'ai',
    'llamaindex',
    '@llamaindex/workflow'
)

$env:PATH = "$nodeHome;$env:PATH"
$failedPackages = [System.Collections.Generic.List[string]]::new()

Get-ChildItem -Path $npmPath -Recurse | Unblock-File

Write-Host "-------------------------------"
foreach ($package in $packages) {
    Write-Host "Checking $package..."
    $checkingPath = Join-Path $modulesPath $package
    if (Test-Path -LiteralPath $checkingPath -PathType Container) {
        Write-Host "$package is installed, upgrading..."
        #& npm upgrade -g $package
    } else {
        Write-Host "$package is not installed, installing..."
        & npm install -g $package
        if ($LASTEXITCODE -ne 0) {
            Write-Warning "npm failed to install/update $package (exit code $LASTEXITCODE)."
            $failedPackages.Add($package)
        }
    }
    Write-Host "-------------------------------"
}

& npm i --save-dev @types/node

if ($failedPackages.Count -gt 0) {
    throw "Failed to install/update: $($failedPackages -join ', ')"
}
