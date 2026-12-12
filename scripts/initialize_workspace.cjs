/** 工作区启动检查。仅在项目内安装缺失的依赖，不修改系统 PATH 或用户 npm 配置。 */
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const packages = require("./workspace_packages.json");

const ROOT = path.resolve(__dirname, "..");
const WINDOWS = process.platform === "win32";
const MODULES = path.join(ROOT, "node_modules");
const MANIFEST = path.join(ROOT, "package.json");
const PROBE_TIMEOUT = 5000;
const NODE_MAJOR = 26;
const VERSION = ["--version"];
const NPM_BIN = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin");
const INSTALL_OPTIONS = ["install", "--include=dev", "--ignore-scripts", "--no-audit", "--no-fund"];

/** 用真实的版本命令检查可执行性，兼容将版本写入 stderr 的 OpenSSH。 */
function probe(command, args = VERSION) {
  const result = spawnSync(command, args, {
    cwd: ROOT, encoding: "utf8", windowsHide: true, timeout: PROBE_TIMEOUT,
  });
  if (result.status !== 0) return null;
  return (result.stdout || result.stderr).trim().split(/\r?\n/)[0];
}

/** Windows 直接调用随 Node 附带的 CLI，避免依赖 .ps1 执行策略。 */
function npmCommand(tool, args) {
  return WINDOWS ? [process.execPath, [path.join(NPM_BIN, tool + "-cli.js"), ...args]] : [tool, args];
}

/** 外部工具由各台机器自行管理，缺少辅助命令不阻止调试。 */
function checkTools() {
  const tools = [
    ["git", "Git", "Git.Git"],
    ["rg", "ripgrep", "BurntSushi.ripgrep.MSVC"],
    ["curl", "curl"], ["tar", "tar"], ["ssh", "OpenSSH 客户端"],
    ["pwsh", "PowerShell 7", "Microsoft.PowerShell"],
    ["fd", "文件查找工具 fd", "sharkdp.fd"],
    ["jq", "JSON 工具 jq", "jqlang.jq"],
    ["ffmpeg", "音视频处理工具 FFmpeg", "Gyan.FFmpeg"],
    ["magick", "图片处理工具 ImageMagick", "ImageMagick.ImageMagick"],
  ];
  const winget = WINDOWS && probe("winget");
  if (WINDOWS && !winget) console.warn("[提示] 未找到 winget，可通过 Windows 应用安装程序获取。");
  if (WINDOWS && !probe("where.exe", ["node"])) console.warn("[警告] 请检查 PATH 是否包含 Windows System32。");
  const python = (WINDOWS && probe("py", ["-3", "--version"])) || probe("python3") || probe("python");
  if (python && /^Python 3\./.test(python)) console.log("[可用]", python);
  else console.warn("[警告] 未检测到 Python 3，部分原生依赖构建及辅助脚本需要它。");
  for (const [name, hint, id] of tools) {
    const version = probe(name, name === "ssh" ? ["-V"] : name === "ffmpeg" ? ["-version"] : VERSION);
    if (version) console.log("[可用]", version);
    else console.warn(`[警告] 无法执行 ${name}，请检查 PATH 或按需安装 ${hint}。`,
      winget && id ? `winget install --id ${id} -e` : "");
  }
}

/** 检查本地命令入口，避免全局安装掩盖工作区依赖缺失。 */
function localTool(name) {
  const target = path.join(MODULES, ".bin", name + (WINDOWS ? ".cmd" : ""));
  return WINDOWS ? probe("cmd.exe", ["/d", "/c", `node_modules\\.bin\\${name}.cmd --version`]) : probe(target);
}

/** 首次克隆时用已验证的版本建立本地清单；已有清单保留本机的版本选择。 */
function ensureDependencies() {
  if (!fs.existsSync(MANIFEST)) {
    const manifest = { private: true, dependencies: packages };
    fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" });
    console.log("[初始化] 已创建本地 package.json。");
  }
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, "utf8").replace(/^\uFEFF/, ""));
  const declared = { ...manifest.dependencies, ...manifest.devDependencies };
  const missing = Object.keys({ ...packages, ...declared }).filter(name =>
    !fs.existsSync(path.join(MODULES, name, "package.json")));
  const tools = ["tsc", "tsx"];
  const versions = tools.map(localTool);
  const needsInstall = missing.length || versions.some(version => !version);
  if (needsInstall) {
    const additions = missing.filter(name => !Object.hasOwn(declared, name))
      .map(name => `${name}@${packages[name]}`);
    console.log("[初始化]", missing.length ? `正在补齐 ${missing.length} 个本地依赖。` : "正在恢复 tsc / tsx 命令入口。");
    console.warn("[提示] 自动安装跳过安装脚本。如原生模块不可用，请审查后单独执行 npm rebuild <包名>。");
    const [command, args] = npmCommand("npm", ["--prefix", ROOT, ...INSTALL_OPTIONS, ...additions]);
    const result = spawnSync(command, args, { cwd: ROOT, windowsHide: true, stdio: "inherit" });
    if (result.status !== 0) throw new Error("依赖安装失败，请检查网络、npm 源、权限和上方日志后重新运行任务。");
    const unresolved = missing.filter(name => !fs.existsSync(path.join(MODULES, name, "package.json")));
    if (unresolved.length) throw new Error("仍缺少依赖 " + unresolved.join(", "));
  }
  for (const [index, name] of tools.entries()) {
    const version = needsInstall ? localTool(name) : versions[index];
    if (!version) throw new Error(`本地 ${name} 不可用，请检查 npm 的 bin-links 设置和当前平台的 node_modules。`);
    console.log("[可用]", name, version);
  }
}

/** 失败时向 VS Code 返回非零退出码，避免在依赖不完整时直接启动服务。 */
function initializeWorkspace() {
  console.log("[可用] Node.js", process.version, process.execPath);
  if (/\$\{(?:workspaceFolder|env:)/.test(process.env.PATH || "")) {
    console.warn("[警告] PATH 中仍有未展开的变量，请检查终端和 Codex 的环境配置。");
  }
  checkTools();
  if (Number(process.versions.node.split(".")[0]) < NODE_MAJOR) {
    console.warn("[警告] 项目使用 Node.js 26，请升级到该版本以避免兼容性问题。");
  }
  for (const name of ["npm", "npx"]) {
    const version = probe(...npmCommand(name, VERSION));
    if (!version) throw new Error(`未找到 ${name}，请恢复完整的 Node.js 和 npm 安装。`);
    console.log("[可用]", name, version);
  }
  ensureDependencies();
  console.log("[完成] 工作区依赖可用。外部工具安装后，请重启 VS Code 并重新检查。");
}

try {
  initializeWorkspace();
} catch (error) {
  console.error("[错误]", error.message);
  process.exitCode = 1;
}
