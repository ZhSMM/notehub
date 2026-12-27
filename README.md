# NoteHub

基于 Markdown 的本地笔记软件 · Rust + Tauri 2 + React + TypeScript + SQLite(FTS5)

> 设计文档见 [DESIGN.md](./DESIGN.md) —— 包含完整的架构决策、数据模型、流程时序与风险登记。

## 它是什么

- **笔记就是标准的 `.md` 文件**，放在你自己选的目录里。可以用 Git 管理，可以用任何编辑器打开，不被应用锁死。
- 应用提供**树形目录**、**分屏编辑 + 实时预览**、**全文搜索**（中文可用）、**标签**、**回收站**（可设保留期自动清理）、**双向链接 `[[标题]]`**、**书签**、**最近打开**、**导入导出**、**编辑器↔预览滚动同步**、**代码高亮**、**命令面板 Ctrl+K**、**应用设置面板**。
- SQLite 索引放在**你自己的笔记库里**（`<库根>/.notehub/index.db`），日志也在旁边
  （`<库根>/.notehub/notehub.log`）——打开笔记库就能看到，不用去翻系统目录。
  索引是派生数据，删了能从文件重建，笔记不会丢。应用会自动在库根维护一份 `.gitignore`，
  把索引/日志/回收站排除出版本库（但**用户数据 `meta.json` 照常提交**）。
- 应用级设置（回收站保留期等）存在 `%APPDATA%/com.notehub.desktop/settings.json`——
  它不属于任何一个笔记库，换库之后设置不变。

## 快速开始

### 直接安装使用

下载 [Releases 里的安装包](https://github.com/ZhSMM/notehub/releases/tag/v0.3.0)：

```
NoteHub_0.3.0_x64-setup.exe     ← NSIS 安装包，2.64 MiB，Windows x64
```

双击安装 → 桌面出现 "NoteHub" 图标 → 启动后点"打开笔记库"选一个目录即可。
**笔记库就是你自己选的那个文件夹**，应用不会往里面塞任何数据库文件。

> 仓库里不存二进制产物（每个 clone 都会多几百 MB），
> 所以本地编译出来的安装包在 `src-tauri/target/release/bundle/nsis/` 下——
> 那个目录被 `.gitignore` 忽略了，只有自己构建的人才会有。

### 自己构建

```bash
# 1. 安装前端依赖
pnpm install

# 2. 开发模式（Vite 起前端，Rust 起后端，HMR 热更新）
pnpm tauri dev

# 3. 只跑前端（浏览器里看界面，后端调用会失败）
pnpm dev

# 4. 打包 Windows 安装包（输出到 src-tauri/target/release/bundle/nsis/）
pnpm tauri build
```

> `pnpm tauri build` 会依次跑 `tsc --noEmit && vite build`（前端）、`cargo build --release`（Rust）、
> 再用 NSIS 生成安装包。实测 Rust release 编译约 2 分半钟。
> NSIS 工具链首次使用会从 GitHub 下载（约 20MB）到 `%LOCALAPPDATA%\tauri\NSIS`；
> 如果网络不通，它会复用已缓存的版本。
> 产物是 2.64 MiB 的 `NoteHub_0.3.0_x64-setup.exe`，
> 想放上去给别人下载的话，可以用 `gh release create` 挂成 Release。

### 直接打开某个笔记库

应用支持命令行参数，启动时直接打开指定的库，不用点原生对话框：

```bash
# 开发模式
cargo run --manifest-path src-tauri/Cargo.toml -- ./example-vault

# 打包后
notehub.exe "D:\我的笔记"
```

仓库里带了一个 `example-vault/` 示例库（含中文内容，可以直接试全文检索）。

### 环境要求

| 组件 | 版本 | 说明 |
| --- | --- | --- |
| Rust | ≥ 1.94（实测 1.100.1） | Tauri 2.13 及最新传递依赖的 MSRV 要求 |
| Node.js | ≥ 20 | 实测 25.3.0 |
| pnpm | ≥ 9 | 实测 10.28.0 |
| MSVC Build Tools | C++ 桌面开发工作负载 | Windows 上编译 Rust 与 SQLite C 源码必需 |
| WebView2 Runtime | 运行时 | Windows 10/11 自带；缺失时 Tauri 窗口无法渲染 |

> `rust-toolchain.toml` 里锁定的是 `stable` 而不是精确补丁号——精确版本会让 rustup 去下载独立工具链副本，国内镜像常常 404。

## 目录结构

```
notehub/
├─ DESIGN.md                 设计文档（先读这个）
├─ README.md
├─ package.json              前端依赖与脚本
├─ vite.config.ts            前端构建配置（端口 1420，与 tauri.conf.json 对应）
├─ index.html
├─ docs/
│  └─ screenshots/           界面截图（真机 CDP 抓的）
├─ scripts/
│  ├─ make-icons.ps1         图标生成脚本
│  ├─ cdp.mjs                零依赖 CDP 客户端（连进应用的 WebView 做界面验收）
│  ├─ check-*.mjs            二十三份界面验收脚本
│  ├─ run-conflict-scenario.ps1  外部修改冲突场景的端到端编排
│  ├─ run-native-dialog-scenario.ps1  原生文件对话框的端到端编排
│  ├─ run-new-features-scenario.ps1   三个新功能的端到端编排（高亮/命令面板/设置）
│  ├─ prepare-test-vault.ps1     重建界面验收用的测试夹具
│  ├─ list-windows.ps1            列出桌面顶层窗口（找原生对话框用）
├─ src/                      前端（React）
│  ├─ api/                   类型化 IPC 封装（client.ts 是唯一 invoke 入口）
│  ├─ store/                 Zustand 状态（tree / editor / ui / search / tag / drag
│  │                         / wikilink / recent / sync / command / settings）
│  ├─ components/
│  │  ├─ tree/               目录树、最近打开分区
│  │  ├─ editor/             CodeMirror 编辑器
│  │  ├─ preview/            markdown-it 预览 + 双链插件 + 源码行号插件 + 代码高亮
│  │  ├─ search/             全文搜索面板
│  │  ├─ star/               书签面板
│  │  ├─ backup/             导入导出面板
│  │  ├─ trash/              回收站浮层
│  │  └─ common/             工具栏 / 状态栏 / 确认框 / 冲突弹窗 / Toast / 内联输入框
│  │                         / 命令面板 / 设置面板
│  ├─ hooks/                 useAutoSave / useTreeEvents / useScrollSync
│  │                         / useExternalChangeWatch …
│  ├─ lib/                   零依赖纯算法：scrollSync（滚动同步）/ fuzzy（模糊搜索）
│  │                         / commands（命令表）/ createTarget（新建目标规则）
│  └─ styles/                全局样式 + code.css（高亮主题）/ command.css
├─ tests/
│  └─ frontend/               前端单元测试（node --test）
└─ src-tauri/                 后端（Rust）
│  ├─ Cargo.toml
│  ├─ tauri.conf.json
│  ├─ capabilities/          权限声明
│  ├─ icons/                 应用图标
│  └─ src/
│     ├─ lib.rs              启动装配
│     ├─ error.rs            统一错误模型
│     ├─ state.rs            全局状态
│     ├─ settings.rs         应用设置（读写 settings.json）
│     ├─ logging.rs          日志：控制台 + <库根>/.notehub/notehub.log 双写
│     ├─ models/             DTO 与内部模型
│     ├─ db/                 SQLite schema 与仓储层
│     ├─ fs/                 路径 / front-matter / 原子写 / 扫描 / 监听 / .gitignore 自动维护
│     ├─ text.rs             中文分词展开（FTS5 检索的关键）
│     ├─ services/           业务规则（note / tree / search / backup / wikilink）
│     ├─ commands/           Tauri 命令（薄层）
│     └─ events.rs           事件定义
```

## 0.2.0 新增的三块功能

### 代码高亮

笔记里写 ```` ```rust ```` 这样的代码块，预览里会自动着色（关键字、字符串、函数名、类型……）。

用的是 **highlight.js**（纯 JS）。之所以不选更"准"的 Shiki：Shiki 跑的是 WASM 版 TextMate 引擎，
体积大一个量级，而且 WASM 文件在离线环境还要额外缓存——桌面软件用 WASM 不划算。
代价是个别冷门语言着色不完美；没写语言名的代码块会退化成纯文本（不乱标）。

> ⚠️ 代码块的高亮是**自己写的渲染规则**（`src/components/preview/markdownIt.ts` 的 `installFenceRenderer`），
> 不是 markdown-it 自带的 `highlight` 选项。原因：后者返回的 HTML 只要以 `<pre` 开头，
> markdown-it 就原样吐出，`data-src-line`（源码行号）会丢——**滚动同步会静默错位且不报错**。

### 命令面板（Ctrl+K）

按 `Ctrl+K` 打开，能干的事包括：新建笔记 / 新建文件夹 / 保存 / 收藏切换 / 切换三种视图 /
打开搜索 / 打开书签 / 打开回收站 / 打开导入导出 / 打开设置 / 重建索引 / 按标签筛选。

- 列表上半部分是**笔记**（按标题模糊匹配），下半部分是**命令**；
- `↑` `↓` 选，`Enter` 执行，`Esc` 关闭；
- 命令表是**函数**（`src/lib/commands.ts` 的 `buildCommands()`）而不是常量数组——
  因为每条命令能不能用取决于当前状态（现在已经是编辑模式了，"切换到编辑模式"就没意义）。

模糊搜索是自己写的零依赖纯函数（`src/lib/fuzzy.ts`），没引 cmdk 之类的现成库。

### 应用设置面板

顶栏「设置」按钮打开，目前能改两样：

| 设置 | 取值 | 说明 |
| --- | --- | --- |
| 回收站保留期 | 7 / 30 / 90 天 / 永不 | 超过这个天数的回收站条目会被**物理删除**（不可恢复）。默认 30 天，0 = 永不自动清理 |
| 把 UUID 回写进笔记文件 | 开 / 关 | 关掉后，重命名时双链与书签更容易失效 |

设置存在 `%APPDATA%/com.notehub.desktop/settings.json`，**不在笔记库里，也不在索引库里**
（索引库随时可能被删掉重建，用户偏好放进去会被顺手清掉）。

> 自动清理的触发点是**打开笔记库**那个时刻，不是定时器——应用不一定常驻，
> 靠"开库时清一次"既省事又保证用户一打开应用就会跑到。

## 索引库与日志放在哪

打开一个笔记库之后，它的 `.notehub/` 目录里会长这样：

```
我的笔记/
├─ .gitignore                   ← 应用自动生成/维护
├─ 欢迎.md
└─ .notehub/
   ├─ meta.json                 ← 用户数据：库级设置（要提交）
   ├─ index.db                  ← 索引数据库（不提交）
   ├─ index.db-wal              ← SQLite 预写日志（不提交）
   ├─ index.db-shm              ← SQLite 共享内存（不提交）
   ├─ notehub.log               ← 应用日志（不提交）
   └─ trash/                    ← 回收站（不提交）
```

**为什么放在这里而不是系统目录**：系统目录（`%APPDATA%`）里的文件用户根本找不到，
出问题也没法直接打开看。放在自己的笔记库旁边，一眼就能看到。

**代价与对策**：索引库是**二进制文件**，每台设备的内容都不一样，进了 Git 必然冲突。
所以应用打开库的时候，会**自动在库根维护一份 `.gitignore`**：

```
# >>> NoteHub 自动维护 >>>
...
.notehub/index.db
.notehub/index.db-wal
.notehub/index.db-shm
.notehub/notehub.log
.notehub/trash/
# <<< NoteHub 自动维护 <<<
```

- **只动自己那一段**：用标记行框起来，你原有的 `.gitignore` 规则一行都不会被改；
- **重复打开不会重复添加**：整段替换，规则清单始终是最新的；
- **`meta.json` 不会被忽略**——它存着文件夹的稳定 UUID，是**用户数据**，
  换设备后如果 ID 变了，双链和书签会失效。

**索引可以随时删**：它是派生数据，删掉应用会自动从 Markdown 重建，笔记不会丢。

## 分层铁律

| 层 | 允许做 | 禁止做 |
| --- | --- | --- |
| `commands/` | 校验入参、调 service、包装错误 | 写 SQL、碰文件、含业务判断 |
| `services/` | 编排业务流程、事务边界 | 直接暴露 rusqlite 类型 |
| `db/` `fs/` | 各自的原子操作 | 跨层调用 |
| 前端 `api/` | 调用 invoke、转换类型 | 业务规则判断 |

## 实测记录（2026-12-27）

| 项目 | 结果 |
| --- | --- |
| 后端测试 | 89 个全绿（43 单元 + 39 集成 + 7 集成） |
| 前端测试 | 31 个全绿（`pnpm test:frontend`） |
| 前端类型检查 | `tsc --noEmit` 零错误 |
| 前端构建 | `vite build` 通过（1699 模块，3.23s） |
| Rust release 编译 | 1 分 35 秒 |
| NSIS 安装包 | `NoteHub_0.3.0_x64-setup.exe`，2.64 MiB |
| 冷启动扫描（3 篇示例笔记） | 4 ms |
| 索引重建（删掉 .db 后重开） | 自动重建，UUID 保持不变 |
| 外部改动实时同步 | 运行中新建 .md → 日志 `检测到外部改动，已同步 1 个节点` → UUID v7 自动回写进 front-matter |

### 界面验收（真机 CDP 驱动）

界面部分用 **WebView2 远程调试端口**做了真机验收：Tauri 在 Windows 上用 WebView2 渲染界面，
设一个环境变量就能打开 Chrome DevTools Protocol 端口，于是可以**连进应用自己的 WebView**，
读真实 DOM、点真实按钮、截应用窗口的真实画面。

```powershell
# 启动应用并打开调试端口
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=9333'
& 'src-tauri\target\release\notehub.exe' '你的笔记库'

# 另开一个终端
node scripts/cdp.mjs targets              # 列出可调试的页面
node scripts/cdp.mjs shot out.png        # 截图应用界面
node scripts/cdp.mjs eval-file test.mjs  # 执行一段 JS（从文件读，避开 PowerShell 转义）
```

`scripts/cdp.mjs` 是**零依赖**的极简 CDP 客户端（只用 Node 22+ 自带的全局 `WebSocket`），
`scripts/check-*.mjs` 是二十三份验收脚本。这条路**不需要后台桌面**，适合做无人值守的界面回归。

**第一次跑之前**先重建测试夹具（`gui-test-vault/` 是本地临时目录，不进版本库）：

```powershell
pwsh scripts/prepare-test-vault.ps1   # 建出 欢迎.md / 长笔记.md(2万字) / Tauri 架构.md / 甲、乙两篇同名笔记
```

原生文件对话框那部分由 `run-native-dialog-scenario.ps1` 接手（它用 Win32 消息驱动对话框，
原因见 [DESIGN.md 附录 E.4](./DESIGN.md)）：

```powershell
pwsh scripts/run-native-dialog-scenario.ps1 -Mode export   # 导出：另存为框 → 填路径 → 保存 → 验 ZIP
pwsh scripts/run-native-dialog-scenario.ps1 -Mode import   # 导入：打开框 → 选文件 → 验树里多出笔记
```

本轮实测结论：

| 功能 | 结论 |
| --- | --- |
| 双链渲染 | 存在的=蓝色链接、不存在的=灰色虚线（`wikilink--missing`）、带别名的显示别名但保留标题 |
| 双链点击 | 点了 `[[Tauri 架构]]` → 状态栏切到 `Tauri 架构.md`，跳转成功 |
| 不存在的双链 | 弹提示条「『根本不存在的笔记』还不存在」+「创建」按钮 → 点创建真的建出了文件并打开 |
| **同名双链歧义** | `甲/读书笔记.md` 与 `乙/读书笔记.md` 同名 → 点 `[[读书笔记]]` 跳到最近更新的那篇，**并弹提示「存在多个同名笔记，已跳转到最近更新的那个」** |
| 书签 | 点 ☆ → **磁盘 front-matter 出现 `starred: true`**；书签面板正确列出，可「取消收藏」 |
| 最近打开 | 左栏分区正确显示，最近打开的排在最前 |
| 导入/导出 | 面板四个入口齐全；选中笔记时「当前文件夹（.zip）」正确置灰 |
| 滚动同步 | 编辑器→预览（0→1620）、预览→编辑器（1654→6.4）双向都生效；关掉开关后不联动，打开后恢复 |
| 同步开关 | 关：预览不动；开：预览跟随。按钮样式同步变化 |
| **外部修改冲突** | 编辑器有未保存改动 + 磁盘被外部改 → 弹「笔记已被外部修改」对话框，三个按钮齐全 |
| **「重新载入」** | 点它之后编辑器**真的**换成磁盘内容：用户打的字消失、外部追加的那行出现、状态栏回到「已保存」 |
| **「保留我的」** | 点它之后磁盘被我的版本覆盖：外部追加的那行从文件里消失、我的改动写进去了 |
| **原生「另存为」** | 点「整个笔记库（.zip）」→ **Windows 原生的另存为框真的弹出来**（类名 `#32770`，标题「导出压缩包」）→ 填路径点「保存」→ ZIP 落盘，解压后 `甲/`、`乙/` 子目录结构完整保留 |
| **原生「打开」** | 点「导入文件」→ 原生打开框弹出 → 选文件 → 提示条「导入 1 个文件」，目录树和磁盘上都多出那篇笔记 |
| **一万字文档的滚动同步** | 20,685 字长笔记（201 个预览块）：打开 133ms；同步延迟 110–118ms（含 100ms 防抖，实际计算 10–18ms）；连续滚 61 步 1215ms，**长任务 0 个**、74 帧 / 理论满帧 73 帧（不丢帧） |
| 状态栏计数 | 6 节点/5 笔记 → 7 节点/6 笔记，**自动刷新** |
| 命令行启动 | `notehub.exe <库路径>` 直接进主界面（不进欢迎页） |
| **代码高亮** | 代码块出现 `hljs-keyword` / `hljs-title` / `hljs-string` / `hljs-variable` / `hljs-built_in` 等 token；没标语言的不着色；**代码块仍带 `data-src-line`** |
| **命令面板 Ctrl+K** | 面板打开 → 17 条命令（15 条固定 + 每个标签一条筛选）、输入框自动聚焦、底部有快捷键提示；输入「视图」收窄到 1 条；输入「预览」回车 → **主区真的变成预览模式**（`.panes--preview`） |
| **设置面板** | 顶栏「设置」→ 面板出现 → 保留期 4 个预设（7 / 30 / 90 / 永不）且当前值高亮 → 点「90 天」→ `%APPDATA%/com.notehub.desktop/settings.json` 真的变成 90 → 点「立即清理过期条目」→ 提示「没有超过保留期的条目」（前端→后端→磁盘整条链路通） |
| **索引库搬进笔记库** | `<库根>/.notehub/` 下同时出现 `index.db` 和 `notehub.log`；库根自动多出一份 `.gitignore`（索引/日志/回收站被排除，`meta.json` 没被排除）；**旧位置 `%APPDATA%` 的旧索引被自动搬过来**；树里只有真实笔记（8 节点 / 6 笔记，系统文件没混进去）；库里手工新建一个 `.md` → 日志里出现**一次**「检测到外部改动，已同步 1 个节点」，进程 CPU 正常（不是死循环） |

### 这一轮 GUI 验收抓出来的问题

**状态栏的「N 个节点 / M 篇笔记」不刷新。**
`vaultInfo` 原来只在启动和"重建索引"时拉一次，所以建完/删完/移动完笔记，计数还是旧的。
修法：在 `tree-changed` 事件里顺手 `get_vault_info()` 刷新一次
（`src/hooks/useTreeEvents.ts`）—— 任何结构性变化后端都会广播这个事件，钩在那里最合适。

**命令行启动停在欢迎页。**
后端是**异步**开库的，前端 bootstrap 抢在开库完成前就去查，拿到 `null`，于是以为"还没指定库"。
修法：后端新增 `VAULT_OPENED` 事件，前端改成**先订阅事件、再查询状态**（`src/App.tsx`）。

**点「重新载入」编辑器纹丝不动。**
编辑器（CodeMirror 的文档）才是真相，store 里的 `content` 只是它的镜像。
原来直接改镜像 → 屏幕上的编辑器不动，用户敲一下键盘外部改动就被冲掉了。
修法：改成「请求 + 回执」——`requestExternalContent()` 提请求 → `EditorPane` 真正替换文档 →
`applyExternalContent()` 把镜像同步回去（`src/store/editorStore.ts` + `src/components/editor/EditorPane.tsx`）。

**编辑器一片空白。**
CodeMirror 的挂载点是被条件渲染的，挂载那一刻 `containerRef.current` 是 `null`，
创建视图的 effect 直接 `return` 了，而且它的依赖 `[setContent]` 永远不会变 → 视图永远建不起来，
而且**没有任何报错**。切换一次视图模式反而会"恢复"，特别误导。
修法：宿主 `div` 永远渲染，占位提示改成盖在它上面的绝对定位浮层。

**原生文件对话框怎么验的。**
「导出」的最后一步是 Windows 的**原生**另存为框，它不在 WebView 里，CDP 点不到。
UI Automation 这条路也走不通（实测：从桌面根枚举**根本看不到**这个被拥有的对话框；
就算用 `FromHandle` 拿到，Windows 11 把控件放在 XAML 宿主里，
UIA 把输入框和按钮都报成 `Pane`，没有 `ValuePattern` 也没有 `InvokePattern`）。
最后走的是 **Win32 消息**：`WM_SETTEXT` 写文件名输入框、`BM_CLICK` 点 id=1 的确认按钮。
详见 [DESIGN.md 附录 E.4](./DESIGN.md)。

## 测试

### 后端（Rust）

```bash
cd src-tauri
cargo test --offline   # 单元测试 + 集成测试（用临时目录当虚拟笔记库）
cargo clippy           # 静态检查
```

当前 **43 个单元测试 + 39 个集成测试 + 7 个集成测试全部通过**（89 个）。

集成测试分两个文件：

- `tests/note_lifecycle.rs`（7 个）——笔记主线：完整生命周期、同名加后缀、移动防环、拖到库根、清空回收站、中文全文检索、重建索引后笔记不丢。
- `tests/advanced_features.rs`（39 个）——外围能力：双链解析/歧义/按文件名回退、导出 md 与 zip 的目录结构、导入不覆盖同名文件（大小写不敏感也算同名）、zip-slip 路径穿越防护、id 冲突重新分配、书签落盘与重建索引后不丢、最近打开的排序与上限、**应用设置的存取与容错**、**回收站保留期清理**（到期清掉 / 未到期保留 / 保留期为 0 不清 / 文件夹里的笔记一起清 / 清理后全文索引不留孤儿）、**索引库位置 / `.gitignore` 自动维护 / 旧索引迁移 / 监听器忽略规则**。

覆盖的关键场景：路径穿越拦截、front-matter 未知字段保留、坏 YAML 不丢内容、原子写覆盖、扫描幂等性、重建索引后 ID 不变、中文分词展开与 FTS 语法转义、祖先判断方向、移动防环、回收站还原与清空、导入导出的目录结构与命名。

> ⚠️ `cargo test` 建议加 `--offline`。不带该参数时 cargo 会尝试更新 crates.io 索引，
> 在网络不通时会长时间阻塞在等待状态（看起来像卡死，其实是网络等待）。
> 另外跑测试前先 `Stop-Process` 掉残留的 `notehub` / `note_lifecycle` 进程，
> 否则链接阶段会报 `LNK1104`（测试二进制被占用）。

### 前端（TypeScript）

```bash
pnpm test:frontend
```

当前 **31 个测试全部通过**（`tests/frontend/frontend.test.ts`），跑的是 Node 自带的
`node --test` + Node 25 的**类型剥离**（直接跑 `.ts`，不用编译）。

| 覆盖的东西 | 为什么值得测 |
| --- | --- |
| 双链渲染：存在 / 不存在 / 别名 / **属性转义** / 不误伤普通链接 / 空 `[[]]` | 双链标题是用户文本，属性没转义就能把 HTML 标签打穿 |
| `data-src-line` 源码行号 | 滚动同步全靠它定位，错了就是"滚到 A 处预览跳到 B 处" |
| 二分查找（4 例）+ 视口定位（2 例） | 边界最容易错：行号落在两块之间该取哪个 |
| **代码高亮**：注册语言后真的着色 / 没标语言时降级纯文本 / **语言名不进 class 属性**（防注入）/ **代码块保留 `data-src-line`** | 语言名来自用户写的 Markdown，直接拼进 `class` 就是注入漏洞 |
| **模糊搜索**（5 例）：子序列命中 / 顺序不对不命中 / 连续命中得分更高 / 开头命中得分更高 / 短的候选排前面 | 命令面板的排序规则全靠它 |
| **新建目标规则**（3 例）：没选 → 库根 / 选中文件夹 → 建在里面 / 选中笔记 → 建到它所在的文件夹 | 这条规则以前在两个组件里各写了一遍，容易改漏一边 |

**没装 jsdom 的原因**：要测的都是"纯函数 + 字符串"，不需要真 DOM。
装一个 jsdom 只为跑几个纯函数不划算——所以把滚动同步的算法抽到了
`src/lib/scrollSync.ts`（零 import 的叶子模块），任何环境都能直接 import。

> ⚠️ 这套测试**不覆盖**：React 组件渲染、真实滚动事件、真实 IPC 往返。
> 那些需要 jsdom / 浏览器环境，属于二期。

## 自学入口

| 我想…… | 去看 |
| --- | --- |
| 搞清楚某个设计为什么这么做 | [DESIGN.md §2 核心设计决策](./DESIGN.md) |
| 知道前端能调用哪些后端接口 | [DESIGN.md §8 IPC 契约](./DESIGN.md) 或 `src/api/client.ts` 顶部注释 |
| 加一个新功能，该动哪几个文件 | [DESIGN.md 附录 C · 改动对照表](./DESIGN.md) |
| 检验自己是不是真读懂了 | [DESIGN.md 附录 D · 理解自测题](./DESIGN.md)（29 题，附答案） |
| 手动走一遍验收流程 | [DESIGN.md §14 · 自测清单](./DESIGN.md)（27 步） |

## 版本历史

| 版本 | 新增 |
| --- | --- |
| **0.3.0** | **索引库与日志搬进笔记库**（`<库根>/.notehub/`）+ 打开库时自动维护库根 `.gitignore` |
| 0.2.0 | 代码高亮、命令面板 Ctrl+K、回收站保留期自动清理 + 应用设置面板 |
| 0.1.0 | 树形目录 / 分屏编辑 + 实时预览 / 全文搜索（中文可用）/ 标签 / 回收站 / 双链 `[[标题]]` / 书签 / 最近打开 / 导入导出 / 滚动同步 / 外部修改冲突弹窗 |

## 已知限制

- **Windows 上 `rename` 不能覆盖已有文件**——`fs/atomic.rs` 用"备份 + 改名"规避，代价是中间有一个极短的窗口期。
- **YAML front-matter 写坏时**，应用会把它当正文保留（不丢数据），但不会自动修复。
- **回收站的目录还原**在目标位置被占用时会自动加序号，不会覆盖。
- **搜索只跳到第一处命中**，没有"下一处/上一处"导航。
- **滚动同步是"块级对齐"而非逐行精确**：按块的首行对齐，一个很长的段落内部不会逐行跟随；且只在**分屏模式**下生效。
- **双链不支持 `[[#当前文档内标题]]`**（锚点式双链），只支持 `[[标题]]` 与 `[[标题|别名]]`。
- **导入只支持选文件，不支持选目录**：整库迁移靠"导出 ZIP → 导入 ZIP"。
- **文件夹的书签存在侧车文件** `.notehub/meta.json` 里（文件夹没法写 front-matter）。
- **代码高亮用的是 highlight.js**，语法定义不如 Shiki/TextMate 全，个别冷门语言着色不完美；
  没标语言的代码块会退化成纯文本（不乱标）。
- **回收站的自动清理触发点是"打开笔记库"**：应用长期不开时，过期条目会一直留着，
  直到你下次打开应用才被清掉。
- **从 0.2.x 升级到 0.3.0 后，旧版本留在 `%APPDATA%\com.notehub.desktop\` 的索引文件
  （`notehub-*.db`）会被复制到新位置，但**旧文件不会自动删**——
  它们只是派生数据，删掉没有任何影响，想清干净可以自己删。
