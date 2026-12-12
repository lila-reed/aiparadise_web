# AIParadise_Web

#### 介绍


#### 软件架构
软件架构说明


#### 安装教程

1. 在 VS Code 中打开 `aiparadise_web.code-workspace`。Windows x64 优先使用仓库自带的 Node.js，Linux 和 macOS 请先安装 Node.js 26 和 npm。
2. 确认信任仓库后，允许 VS Code 运行自动任务。打开工作区和调试 `Server` 前会执行 **初始化并检查开发环境**。也可在“终端 → 运行任务”中手动执行，在命令行使用 `node scripts/initialize_workspace.cjs`。
3. 首次运行需要联网。若根目录没有 `package.json`，任务会从 `scripts/workspace_packages.json` 创建本地清单。任务仅在缺少依赖或本地 TypeScript 命令不可用时执行 npm 安装，跳过安装脚本。若原生模块需要构建，请先审查对应包，再执行 `npm rebuild <包名>`。
4. 工作区为新建的集成终端配置 PATH，不改写系统环境变量或用户 npm 配置。Git、ripgrep、Python 等外部工具缺失时，按任务终端中的提示按需安装，重启 VS Code 后重新检查。独立启动的 Codex 和外部终端仍使用各自的系统环境。

#### 使用说明

1.  xxxx
2.  xxxx
3.  xxxx

#### 参与贡献

1.  Fork 本仓库
2.  新建 Feat_xxx 分支
3.  提交代码
4.  新建 Pull Request


#### 特技

1.  使用 Readme\_XXX.md 来支持不同的语言，例如 Readme\_en.md, Readme\_zh.md

