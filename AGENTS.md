# 仓库贡献指南

## 项目结构

- 本仓库是一个 Node.js 服务器应用
- 服务器入口代码和其他模块位于 `server/scripts/`，包括登录、SQLite、通用工具（日志、上传处理等）、LLM API 和智能体工具。入口代码为 `server/scripts/main.js`,其余代码均为 typescripts
- 用于下发至客户端的相关资源，包括浏览器页面、JavaScript、CSS 和图片资源等内容，全部位于 `server/resources/`下的相应目录，其中 `server/resources/scripts/common/` 下包含服务器与浏览器共用的纯算法代码
- 服务器运行配置位于 `server/config/`；项目说明和游戏文档位于 `doc/`。贪吃蛇游戏的共享逻辑及测试位于 `server/resources/scripts/common/games/snake01/`。

## 关键项目工具

项目中已经集成了部分工具，编写或修改服务端代码时可以直接使用这些工具：
- 日志工具在 `server/scripts/utility/log_manager.ts`
- 数据库工具在 `server/scripts/sqlite/sqlite_manager.ts`

## 构建、测试与开发

- 使用 node 进行调试运行，项目自带 node 工具，在 `tools/node-v26.13.1-win-x64/` 下，大多数需要的 npm 包已准备就绪
- `node server/scripts/main.js`：根据 `server/config/main.json` 中的配置启动 HTTP 服务器。
- 使用 tsc --noEmit 指令验证代码编译问题，确保没有编译错误
- 可以在 `/server/scripts/test/` 下任意建立和修改测试代码，此处建立的测试代码不需要清理
- `.bin`目录下存放着运行时生成的文件，包括 sqlite 数据库、日志和上传到服务器的资源，可以令代码此目录存放其他临时文件

## 编码风格与命名

- 文件名使用小写下划线命名法
- 常量使用大写下划线命名法
- 类型名使用 Pascal Case 命名法
- 其他标识符（方法名，变量名，字段名，参数名等）均使用 camel Case 命名法
- 所有类型、数据结构字段和方法都使用注释
- 尽量不要使用匿名字面常量，请将数字和字符串定义成常量或者写入配置 JSON 文件

