#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT_DIR"

if ! command -v npm >/dev/null 2>&1; then
    echo "Error: npm is required but was not found in PATH." >&2
    exit 1
fi

npm config set allow-scripts=pnpm --location=user
npm config set allow-scripts=@opencode/cli --location=user

packages=(
    "pnpm"
    "@opencode/cli"
    "tsc"
    "tsx"
    "esbuild"
    "process"
    "pm2"
    "md5"
    "winston"
    "brew"
    "math"
    "tsx"
    "glob"
    "uuid"
    "ssh2"
    "vite"
    "vitest"
    "zod"
    "run"
    "git"
    "build"
    "sqlite"
    "@types/node"
    "@openai/codex"
    "@openai/codex-sdk"
    "@openai/agents"
    "@anthropic-ai/sdk"
    "@ai-sdk/anthropic@3.0.146"
    "quickjs-emscripten@0.32.0"
    "@anthropic-ai/claude-agent-sdk"
    "protobufjs"
    "@google/genai"
    "@google/adk"
    "@google/adk-devtools"
    "@langchain/core"
    "@langchain/langgraph"
    "elysia"
    "mastra"
    "@mastra/core"
    "@mastra/auth"
    "@mastra/memory"
    "@mastra/libsql"
    "@mastra/pg"
    "@mastra/cloudflare"
    "@mastra/elysia"
    "@mastra/mcp"
    "@mastra/mcp-apps-components"
    "@mastra/server"
    "ai"
    "llamaindex"
    "@llamaindex/workflow"
    "node-modules-inspector"
)

failed_packages=()

echo "-------------------------------"
for package in "${packages[@]}"; do
    package_name="$package"
    if [[ "$package" == @*/* ]]; then
        package_scope="${package%%/*}"
        package_leaf="${package#*/}"
        package_leaf="${package_leaf%%@*}"
        package_name="$package_scope/$package_leaf"
    else
        package_name="${package%%@*}"
    fi

    installed_path="$ROOT_DIR/node_modules/$package_name"
    echo "Checking $package..."
    if [[ -d "$installed_path" ]]; then
        echo "$package is installed, upgrading..."
    else
        echo "$package is not installed, installing..."
        if ! npm install "$package"; then
            echo "Warning: npm failed to install/update $package." >&2
            failed_packages+=("$package")
        fi
    fi
    echo "-------------------------------"
done

npm install-scripts ls
npm install-scripts approve --all
npm install --save-dev @types/node

if ((${#failed_packages[@]} > 0)); then
    printf 'Failed to install/update: %s\n' "${failed_packages[*]}" >&2
    exit 1
fi
