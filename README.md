# dsh-wsl-bridge

dsh-wsl-bridge 是一款适用于 Windows 桌面版 DeepSeek Harness（dsh）的插件。你可以在 dsh 侧栏打开 WSL 2 里的项目，让助手在对应的 Linux 发行版中执行命令、读写文件、搜索代码和使用技能。

在 **设置 → WSL 2 工作区**（终端图标）中选择发行版和项目目录，点击 **添加工作区**。首次连接会自动准备所需组件，无需在 WSL 中手动安装 Node.js、ripgrep 或另一份 dsh，也无需配置 SSH。

| 功能 | 在 WSL 2 工作区中 |
| --- | --- |
| 执行命令 | 助手使用 Bash，在所选发行版的项目目录中运行命令。 |
| 文件和搜索 | `read`、`write`、`edit`、`apply_patch`、`glob` 和 `grep` 使用 Linux 路径，支持相对路径和绝对路径。 |
| 技能 | 从项目和 Linux 用户主目录的 `.dsh/skills`、`.agents/skills` 加载技能。助手、输入框的 `/` 菜单和 `/技能名` 使用同一套 Linux 技能。 |
| 侧栏终端 | 新建终端会在项目目录打开该发行版的登录 Bash。切换工作区后，已有终端保留原来的目录。 |

可以同时打开 Windows 和 WSL 2 工作区。普通 Windows 工作区继续使用本机的命令工具、终端和技能。

## 安装

插件按 DSH NEXT `2.0.28-next` 内的 DeepSeek Harness `0.3.0-rc.2` 接口开发和验证。插件管理页显示为 **WSL 2 工作区**（英文为 **WSL 2 Workspaces**），命令行使用包名 `dsh-wsl-bridge`。

- 在 Windows 中安装并初始化一个 WSL 2 发行版，确认能打开 Bash。在 PowerShell 运行 `wsl.exe --list --verbose`，目标发行版的版本列应为 `2`。
- 仓库已包含编译好的 `lib/`，无需本地编译。请确保 Windows 中的 dsh 能调用 Git 并访问 GitHub。如果刚安装 Git，请重启 dsh。
- 使用 Windows 桌面版的 `desktop` 配置。请勿同时启用官方 SSH 执行主机组合包 `@deepseek-ai/dsh-client-ui-exec-host` 或其他注册了 `exec-host`、`tool-exec-host` 的组合包，以免重复注册服务。

### 从 GitHub 安装最新正式版

1. 打开 GitHub 上的[最新正式版](https://github.com/tayvey/dsh-wsl-bridge/releases/latest)。
2. 在发布说明的「本版本安装地址」下，复制以 `github:tayvey/dsh-wsl-bridge#` 开头的完整一行。
3. 在 dsh 的插件安装入口粘贴地址并安装。按提示完全退出 dsh（包括系统托盘），重新打开后，在 **设置 → WSL 2 工作区** 标题旁确认版本号。

**请保留 `#` 和后面完整的 40 位提交哈希。** 只填仓库地址会安装 `main` 分支的最新代码，可能包含尚未发布的改动。省略哈希、使用短哈希、分支名或版本标签时，仍能检查更新，但发现新版后需要[手动卸载重装](#检查和安装更新)。

### 通过命令行安装和卸载

如果已配置 Windows 版 `dsh` 命令，在 PowerShell 中运行下方命令，按提示粘贴[最新正式版](https://github.com/tayvey/dsh-wsl-bridge/releases/latest)发布说明中的完整安装地址。

```powershell
dsh plugin --profile desktop add (Read-Host "请粘贴完整安装地址")
```

卸载前请先结束 WSL 任务并关闭终端。可以在「插件」中卸载整个组合包，也可以运行以下命令。

```powershell
dsh plugin --profile desktop remove dsh-wsl-bridge
```

卸载后请重启 dsh，并停止使用原来的 WSL 会话。卸载会保留 Linux 项目文件。如需释放缓存空间，可在退出 dsh 后删除对应发行版中的 `~/.cache/dsh-wsl-bridge/`。

## 添加和验证工作区

1. 打开 **设置 → WSL 2 工作区**，在 **发行版** 中选择目标发行版，例如 `Ubuntu`。如果刚安装了发行版，点击 **刷新**。
2. 在 **目录** 中输入已有项目的路径，例如 `~/project` 或 `/home/me/project`。也可以保留默认的 `~`，点击 **浏览**，从 Linux 主目录逐层选择。隐藏目录和符号链接可直接输入路径。
3. 点击 **添加工作区**。首次浏览或添加时，页面会显示连接和下载进度，可以点击 **取消** 后重试。
4. 从左侧工作区列表打开刚添加的项目，使用 **标准（standard）** 预设新建会话。例如，Ubuntu 中的 `~/project` 会显示为 `project · WSL Ubuntu`。

让助手运行下面的命令，再在该会话的侧栏新建一个终端，执行相同的命令。

```sh
uname -s && pwd
```

两处都应显示 `Linux` 和项目的实际路径，例如 `/home/me/project`。如果项目或 Linux 主目录下有技能，可以在输入框中键入 `/` 查看。

dsh 会保存工作区和会话。重复添加同一目录时，页面会提示「工作区已存在」。插件识别 `\\wsl.localhost\` 和 `\\wsl$\` 两种路径，按 Linux 实际路径区分目录，保留大小写。

## 检查和安装更新

每次进入 **设置 → WSL 2 工作区**，插件会自动检查一次更新，也可以点击 **检查更新**。插件只提示新版，不会自动安装。

插件按版本号选择最高的正式版标签，忽略预发布标签和 `main` 分支上尚未发布的提交。

**从 `0.1.0` 试用版切换到正式版**时，由于版本号相同，设置页不会提示升级。请按[安装步骤](#从-github-安装最新正式版)复制正式版地址，结束 WSL 任务并关闭终端，卸载试用版后重新安装。

有正式版后，点击 **查看更新内容** 可展开发布说明。即使已是最新版本，也能查看。下拉框可切换历史版本的说明，更新按钮和安装地址始终指向最新正式版。插件优先读取 GitHub Release 正文，未填写时显示 Git 标签附注。读取失败可点击 **重试**。

**更新前请先结束 WSL 任务并关闭终端。** 发现新版后，按页面显示的按钮操作。

| 当前安装方式 | 页面显示的按钮 | 如何升级 |
| --- | --- | --- |
| 使用本仓库的完整 40 位提交哈希安装，且有插件管理权限 | **更新至 vX.Y.Z** | 点击后由 dsh 安装新版，设置页可能暂时关闭。请按提示重启 dsh。 |
| 本地安装包、分支、标签、短哈希或其他来源 | **复制安装地址** | 复制新版地址，在「插件」中卸载旧版，粘贴地址重新安装并重启 dsh。 |
| 当前窗口无法使用插件管理器 | **复制安装地址** | 在有管理权限的 dsh 中用该地址安装。 |

**复制安装地址** 提供的地址已包含新版的完整提交哈希，用它重装后，后续即可直接更新。复制失败时可手动选中按钮下方的地址。直接更新失败时，页面会提示 dsh 是否已恢复旧版。若无法确认结果，请在「插件」中检查安装状态。

检查更新需要 dsh 窗口能访问 `api.github.com`，不会发送工作区路径或发行版信息。网络故障或 GitHub 限流时，仍可正常使用工作区。

## 首次连接和常见问题

### 首次连接会安装什么？

插件通过 `wsl.exe` 在所选发行版中启动 dsh 自带的执行主机。执行主机使用 Linux 版 Node.js，文件搜索使用 ripgrep（`rg`）。插件优先复用发行版中已有的兼容组件，缺少时由 Windows 下载并校验，保存在当前 Linux 用户的 `~/.cache/dsh-wsl-bridge/` 中。缓存完好时可离线复用，损坏时会重新下载。

这些私有组件仅供执行主机使用。安装无需 `sudo`，不会修改系统包、Shell 配置或项目的 `PATH`。如果项目本身需要 `node`、`npm` 等命令，请在该项目的 WSL 开发环境中配置。

### 找不到发行版或无法浏览目录怎么办？

- 在 PowerShell 中运行 `wsl.exe --list --verbose`，确认发行版使用 WSL 2。发行版改名或重装后，请重新添加工作区。
- 在资源管理器中打开 `\\wsl.localhost\发行版名称\`，确认 Windows 可以访问项目目录。dsh 通过 UNC 路径登记工作区，目录名需要符合 Windows 路径规则。
- 确认发行版的 Bash 登录环境可用。修改登录脚本后，请重启 dsh。

### 组件下载失败怎么办？

插件在 Windows 端优先从 `nodejs.org` 和 `registry.npmjs.org` 下载组件，失败时会尝试 npmmirror 镜像。自动安装支持使用 glibc 的 x64 和 ARM64 发行版，以及使用 musl 的 x64 发行版。发行版需要提供 `/bin/bash`、`tar`、`gzip`、`sha256sum`，用户主目录需要允许写入和执行文件。

- **Node.js 准备失败**会阻止连接。检查 Windows 网络和发行版环境后，再次点击 **浏览** 或 **添加工作区**。
- **仅文件搜索不可用**时，仍可执行命令、读写文件和使用技能。插件会在重启 dsh 后再次尝试准备 ripgrep，成功后即可使用 `grep` 和 `glob`。

## 使用限制

- 建议使用标准预设。PTC 的 `run_code` 解释器由 Windows 启动，插件会拒绝在 WSL 工作区中调用它。当前未覆盖自定义预设、插件控制的持久终端和使用过 dsh worktree 的旧会话。没有命令工具的预设不会额外获得 Bash。
- 助手执行命令时沿用 dsh 的权限设置。连接的发行版或目录与工作区不符时，插件会阻止执行。缺少 Linux 沙箱时，受限命令会被拒绝。手动输入到侧栏终端的命令使用当前 Linux 用户的权限。
- 桌面界面、模型连接、会话存储、文件树和差异视图仍由 Windows 管理。任务管理等与执行主机无关的工具保持原有行为。第三方插件和 MCP 服务不会自动迁入 WSL，依赖本机环境的工具可能无法使用。

## 从源码开发

使用 Node.js 24.22.3 和 npm。在项目目录安装依赖并运行测试。

```sh
npm ci
npm test
npm pack --dry-run
```

`npm test` 会先检查类型并重新构建，再测试首次连接、缓存校验、下载取消、工作区识别、会话隔离及设置页交互。更新测试使用模拟的 GitHub 和插件管理器接口。`npm pack --dry-run` 用于检查打包清单，不生成安装包。修改源码后请将更新的 `lib/` 一起提交，以便直接从 Git 安装。

`src/client.tsx` 注册设置页，`src/workspaces.ts` 负责目录浏览和工作区登记，`src/transport.ts`、`src/bootstrap.ts` 和 `src/launch.sh` 负责连接发行版并准备执行环境。`src/sessions.ts`、`src/catalog.ts` 和 `src/terminal.ts` 分别处理会话工具、技能列表和交互终端。`src/updates.ts` 检查版本并调用 dsh 插件管理器。

### 在 Windows 上验证 WSL 连接

在独立的 Windows 项目目录中安装依赖，避免与 WSL 共用 `node_modules`。将 `Ubuntu` 换成要验证的发行版。

```powershell
npm ci
npm run build
npm run test:wsl -- Ubuntu
```

测试会创建临时 dsh 配置和路径中带有中文、空格的 Linux 项目，验证 Bash、交互终端、文件修改、搜索（可用时）、项目技能、会话恢复和 Windows 工作区隔离。测试会读取现有用户技能的目录信息，不调用模型，也不修改日常桌面配置。测试结束后会清理临时项目和会话。

在 Windows 集成测试中，Bash 退出后 `node-pty` 仍可能保留 ConPTY 输出线程。测试脚本会在确认清理完成后结束自身进程，插件不会退出 dsh 进程。

### 发布正式版

1. 每次发布新版时，同步递增 `package.json` 和 `package-lock.json` 中的插件版本号。运行 `npm test`，将版本号、构建产物和文档一起提交。在该提交上创建与包版本一致的 Git 标签，在标签附注中写明用户可见的改动和升级注意事项。
2. 运行 `git rev-list -n 1 <标签名>` 获取该版本的完整提交哈希。推送提交和标签后，为该标签创建 GitHub Release。
3. 在发布说明末尾写上「本版本安装地址」，另起一行填写 `github:tayvey/dsh-wsl-bridge#` 加上完整的 40 位提交哈希。设置页按纯文本展示说明，建议用短段落或分行列表。
4. 将版本号最高的正式版标记为 GitHub 的 Latest，确认本页的「最新正式版」链接指向该版本。发布预览版或补发旧版时保留原来的 Latest 标记。

后续如需修正安装地址，直接编辑对应的 GitHub Release 即可，无需再修改 README。

## 许可证

本项目采用 [MIT 许可证](./LICENSE)。Copyright (c) 2026 tayvey.
