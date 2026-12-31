# LuaHelper for Winc 0.2.0

适用于 Windows x64，已在 Winc 0.4.1-nightly.4 上验证清单、打包与本机安装。
项目与 luahelper-vscode 和 luahelper-lsp 并列维护，原工程无需改动。

## 安装和更新

安装 Python 3.10+、Node.js 18+ 及 npm。在当前目录运行

    npm.cmd ci --ignore-scripts --no-audit --no-fund
    python build.py --install

如果找不到 Winc，在第二条命令后加 --winc "D:\App\winc\winc.exe"。
已有的插件配置和授权记录由 Winc 管理。安装或升级后，在插件管理中启用 LuaHelper，
按提示确认进程权限。如果列表没有刷新，保存工作后重启 Winc。
同一项目建议只启用一个 Lua 语言服务。

打开 examples 目录并选择 main.lua。把光标放在 GetPlayerScore 的调用位置可测试跳转。
在 return 行设断点，用 LuaHelper-DebugFile 启动调试，查看 player.score。
继续执行后输出 50。

## 功能与原版差异

| 功能 | Winc 实现 |
| --- | --- |
| Lua 分析 | 复用 server/lualsp.exe 和 meta。支持补全、悬浮提示、签名、跳转、引用、重命名、符号和诊断。 |
| 语法与注解 | vscode-textmate 和 Oniguruma 读取原 syntaxes/lua.json，叠加 luahelper/getVarColor 分析结果并输出 UTF-16 Semantic Tokens。修改文件时复用未变化行的词法状态。 |
| 颜色 | colors 控制全局标识符叠加。可选主题 LuaHelper Night 沿用原版橙色和蓝色。Winc 根据主题的变量、函数和类型槽着色，无法按 VSCode 装饰器逐项设色，局部和全局标识符可能同色。主题会影响其他语言，安装时不会自动切换。 |
| 语言编辑 | 注释、括号、自动缩进、单词边界和补全触发由 Winc 控制。提供 --@region 和 --@endregion 折叠，提供 onTypeFormatting 的 ---@ 换行续写，只有客户端发送相应请求时才会触发。VSCode 原版 snippets.json 为空。 |
| 格式化 | 整篇和选区均使用原 lua-format.exe。30 个格式化选项位于插件设置。非默认值覆盖 %LOCALAPPDATA%\LuaHelper-Winc\luafmt.config 的相应字段。选区需要构成可解析的 Lua 片段。 |
| 调试 | 复用 LuaPanda 适配器和调试资源，支持单文件、启动程序、附加、断点、栈、监视、变量和单步。控制台使用 DAP 输出，未提供交互式标准输入。 |
| 命令 | 在 Lua 文件中搜索 LuaHelper。可插入调试代码、打开调试目录、打开格式化配置、复制 LuaPanda.lua、复制各版本 LuaSocket。复制到当前文件目录，不覆盖已有文件。 |
| 文档 | Lua 5.4 离线手册通过系统浏览器打开。安装时把标准库里的 VSCode 命令链接转换为本机文件链接。若编辑器阻止打开本地链接，可使用手册命令。 |
| 状态和日志 | 支持初始化进度令牌、启动耗时和在线人数日志。没有复刻 VSCode 独立状态栏。EnableReport 和 showOnline 默认关闭，启用上报会联系原版统计服务。 |

可在 Winc 插件设置中修改检查开关、忽略目录、引用上限和表字段预览数量等。
忽略列表用分号分隔。修改后如未生效，重启语言服务。默认 cmd rpc 模式自动启动本机服务。
socket rpc 模式仅用于连接已在 127.0.0.1 的 7778 端口启动的 LuaHelper 服务。

## 调试已有项目

参考 examples/.winc/run.json 的 debug 数组。已有配置时合并所需条目。
type 使用 LuaHelper-Debug。program 可以是 Lua 脚本或已接入 LuaPanda 的程序路径。
luaVersion 可选 5.1、5.2、5.3、5.4，默认 5.4。使用自定义 luaPath 时应指定匹配的版本。
可用 packagePath 增加模块搜索路径，args 传递程序参数。

附加调试时，先将 LuaPanda.lua 和匹配版本的 LuaSocket 复制到目标项目可加载的位置。
在 Winc 启动 LuaHelper-Attach，再运行已插入下列代码的目标程序。

    require("LuaPanda").start("127.0.0.1", 8818)

默认仅监听本机回环地址。调试端口可用 connectionPort 配置。
默认使用纯 Lua Hook。原生 C Hook 在随附的 Lua 5.3 上同步断点时会报错。
只有在确认目标环境兼容时才设置 useCHook 为 true。

## 安装布局和验证

- build.py 读取相邻的 package.json 和中文资源，并用 esbuild 构建 Node 适配层。
  上游 TypeScript、语法、调试资源或语言服务器更新后重新执行构建安装。
  修改 Go 代码后需要先更新 luahelper-vscode/server/lualsp.exe。
- 插件位于 %APPDATA%\winc\plugins\luahelper.winc。运行文件按摘要存放在
  %LOCALAPPDATA%\LuaHelper-Winc。Winc 对绝对路径命令要求 process 权限。
- 不带 --install 运行 build.py 会生成本机运行文件及 dist 中的 ZIP。
  Winc pack 只打包清单、主题和许可证，ZIP 引用了本机 Node 和运行目录。
  换电脑或移动 Node 后需重新构建。当前只支持本机 Windows 工作区。
- 在 Winc 移除插件并关闭服务后，可删除上述专用运行目录。若需要保留格式化选项，请先备份 luafmt.config。

以下测试读取已安装的清单并在临时目录启动真实进程。测试不写 Winc 授权记录，也不操作编辑器界面。

    python smoke.py
    python debug_smoke.py

debug_smoke.py 支持通过环境变量 TEST_LUA 指定版本。设置 TEST_ATTACH 为 1 测试附加调试。
