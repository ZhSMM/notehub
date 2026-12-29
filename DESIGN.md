# NoteHub —— 基于 Markdown 的本地笔记软件 · 功能设计文档

| 项目 | 内容 |
| --- | --- |
| 文档版本 | v1.1（0.5.0：图片 / 公式 / 流程图） |
| 日期 | 2026-12-26（初稿）/ 2026-12-29（0.5.0 更新） |
| 技术栈 | Rust 1.92 + Tauri 2.13 + React + TypeScript + SQLite(FTS5) |
| 目标平台 | Windows 优先（代码保持跨平台，macOS/Linux 后续适配） |
| 项目代号 | NoteHub（可改） |

---

## 1. 目标与非目标

### 1.1 产品目标

一个**本地优先**的 Markdown 笔记软件：用户的笔记以**标准 .md 文件**的形式存放在本地目录（称为 *Vault*，库），可以被 Git 管理、被其它编辑器打开、被其它工具读取；应用自身提供树形目录、编辑、检索等增强体验。

### 1.2 本期功能范围（已确认）

| # | 功能 | 优先级 | 实现状态 |
| --- | --- | --- | --- |
| F1 | 笔记增删改查（CRUD） | P0 | ✅ 已完成 |
| F2 | 树形目录结构（无限层级，支持拖拽移动/重命名/排序） | P0 | ✅ 已完成 |
| F3 | Markdown 编辑：分屏源码编辑 + 实时预览，滚动同步 | P0 | ✅ 已完成 |
| F4 | 全文搜索：标题 + 正文，跨目录，跳转命中处 | P1 | ✅ 已完成 |
| F5 | 标签：多标签 + 按标签筛选 | P1 | ✅ 已完成 |
| F6 | 回收站：删除进回收站，可还原 | P1 | ✅ 已完成（可清空，支持保留期自动清理） |
| F7 | 导入导出：Markdown 文件 / 整个库打包成 ZIP | P1 | ✅ 已完成 |
| F8 | 双向链接 `[[标题]]`、书签、最近打开 | P1（因 UUID 解耦而成立） | ✅ 已完成 |
| F9 | 代码高亮（Markdown 代码块按语言着色） | P1 | ✅ 已完成 |
| F10 | 命令面板（Ctrl+K 统一入口 + 模糊搜索） | P1 | ✅ 已完成 |
| F11 | 回收站保留期自动清理 + 应用设置面板 | P1 | ✅ 已完成 |
| F12 | 编辑体验：**编辑器只显示正文**（元数据隐藏、属性行编辑标题标签）、编辑时光标不跳页首 | P1 | ✅ 已完成 |
| F13 | **图片**：库内图片显示（自定义协议 `nhasset://`）+ 粘贴/拖拽插入（自动落到笔记同级的 `assets/`） | P1 | ✅ 已完成 |
| F14 | **公式与流程图**：KaTeX 行内/块级公式 + Mermaid 流程图渲染（都保住 `data-src-line`，滚动同步不受影响） | P1 | ✅ 已完成 |

**实现状态一栏的读法**：✅ 表示代码已落地**并且有自动化测试覆盖**（后端 110 个测试全绿、前端 65 个测试全绿），
不是"代码写了个大概"。尚未实现的部分一律写进 §15，不在这里含糊。

### 1.3 非目标（本版本明确不做）

- **不做**云同步 / 多端实时协同（数据在 Git 里，同步交给 Git）
- **不做**富文本所见即所得编辑器（所见即所得需要维护第二份 AST，成本与 bug 面过大）
- **不做**在线发布 / 分享功能
- **不做**插件系统（本期先把内核做扎实）
- **不做**附件（PDF / 视频 / 任意二进制）的库内管理——v0.5.0 只把**图片**做到了「能显示 + 能插入」这一层；
  别的附件仍然只能手写相对路径引用（`![](a.pdf)` 会当普通外链，不会内嵌预览）
- **不做**图片的「素材库 / 图床」式管理（不做缩略图面板、不做去重、不做素材索引，理由见 §15 Q14）

---

## 2. 核心设计决策

这一节是全文的地基。每条决策都给出**理由**与**被否掉的替代方案**，后续所有章节都从这些决策推导。

### D1 · 存储模型：Markdown 文件是唯一数据源，SQLite 只是派生索引

**决策**：正文、标题、标签、标签以外的自定义字段、笔记 ID，全部存放在 .md 文件里；SQLite 数据库文件放在**笔记库自己的 `.notehub/` 目录里**（`<库根>/.notehub/index.db`），只保存可以从 Vault 完整重建的派生数据（全文索引、路径索引、UI 瞬态状态）。日志文件也放在同一个目录（`<库根>/.notehub/notehub.log`）。

> **⚠️ 本决策在 0.2.1 被推翻过一次。**
> 原决策是"索引放**操作系统应用数据目录**（`%APPDATA%\com.notehub.desktop\`）"，理由是
> "不污染用户的 Git 仓库"。后来按实际使用反馈改成**放在笔记库内部**——
> 系统目录里的文件用户根本找不到，出问题时没法直接打开看。
> 代价（污染 Git 仓库）用**自动生成 `.gitignore`** 解决，见下面"代价与对策"。

**理由**：
- 用户可以直接用 Git 管理笔记库，diff 可读、冲突可解；
- 不锁定：任何编辑器（Obsidian / VSCode / Typora / 纯文本）都能读写同一批文件；
- 索引可丢弃：SQLite 损坏或换机器，删库重建即可，**笔记不会丢失**（这是本设计最重要的性质）；
- **可排查**：索引和日志都在用户自己看得见的笔记库里，出问题直接打开看，不用去翻系统目录。

**代价与对策（索引进 Vault 之后必须处理的两件事）**：

| 代价 | 对策 |
| --- | --- |
| 索引库是**二进制文件**，进了 Git 历史既难看又必然冲突（每台设备的索引都不一样） | 打开库时在库根**自动维护一份 `.gitignore`**，把索引、日志、回收站排除掉 |
| 应用每写一次索引就改一次 `.notehub/index.db`，而文件监听器是**递归**监听库根的 → **死循环**（写索引 → 触发扫描 → 再写索引 → …） | 监听器显式忽略**库根**的 `.notehub/` 目录（`fs::watcher::is_app_meta_path`） |

**`.notehub/` 里两类文件必须区别对待**：

| 文件 | 性质 | 进 Git 吗 |
| --- | --- | --- |
| `index.db` / `-wal` / `-shm` | 索引（派生数据，每台设备不同） | **否** |
| `notehub.log` | 日志（每台设备不同） | **否** |
| `trash/` | 回收站（临时垃圾） | **否** |
| `meta.json` | **用户数据**：文件夹的稳定 UUID、图标、排序 | **是** |

`meta.json` 千万别忽略——它存着文件夹的 UUID（§D2），换设备后 ID 变了，双链和书签会失效。

**应用设置为什么不跟着搬**：设置（回收站保留期等）是**应用级**的，不属于任何一个笔记库——
换了一个库，"保留 30 天"还是 30 天。它继续留在 `%APPDATA%\com.notehub.desktop\settings.json`。

**被否方案**：
- *SQLite 作为主存储*：查询强，但笔记脱离应用不可读，违背"不锁定"目标。
- *SQLite 主 + md 导出*：需要双向同步逻辑，复杂度翻倍，且导出/导入的歧义难处理。

**由此推出的强制不变量（Invariant）**：

> **INV-1**：凡是需要跨会话保留的**用户语义**（笔记 ID、标题、标签、别名、书签状态、文件夹 ID/图标/排序），必须落在文件系统里。
> **INV-2**：SQLite 中的任何一行数据，删除后都能从 Vault 重新扫描出来（可重建性）。
> **INV-3**：不删除用户 Vault 中的任何文件，除非用户显式执行"清空回收站"。

**派生规则**：凡是被违反 INV-1 的设计（例如"书签只存在数据库里"）一律否决——因为一旦 SQLite 丢失，用户的书签就永久消失了。

### D2 · 节点标识：稳定 UUID v7，与文件路径解耦

**决策**：每个节点（笔记 / 文件夹）拥有一个 UUID v7，作为跨会话、跨重命名、跨移动都保持不变的唯一标识。前端所有 API 一律用 UUID 寻址，**路径只是展示属性和索引属性**。

**理由**（这正是需求中提出的核心论证）：
- 如果用路径当 ID，重命名 / 移动会让 **双向链接、书签、最近打开、搜索历史全部失效**；
- UUID v7 前 48 位是毫秒时间戳，天然按时间有序 → 作为 SQLite 主键时索引局部性好（避免随机 UUID 造成的 B-tree 页面分裂）；
- UUID 不含时间/机器信息，不泄漏隐私。

**UUID 存在哪（关键落地问题）**：
- **笔记**：`front-matter` 的 `id:` 字段。
- **文件夹**：文件夹内**懒创建**的侧车文件 `.notehub/meta.json`：`{"id": "...", "icon": null, "order": 0}`。
  - *为什么懒创建*：绝大多数文件夹永远不需要被链接或收藏，没必要往用户的目录里塞隐藏文件；只有当文件夹需要自定义 ID/图标/排序时才创建。
  - *为什么放文件夹内部*：文件夹被移动时侧车文件跟着走，ID 天然保留。
- **外部新建的节点**（用户在 VSCode 里手动建的文件）：首次扫描时**回写** UUID（可在设置里关闭回写，关闭时该节点退化为"路径标识"，并给出提示）。

### D3 · 树形模型：邻接表（parent_id）

**决策**：SQLite 用**邻接表**存树：`nodes.parent_id` 自引用 + `nodes.sort_order` 同级排序。

**理由**：
- 笔记树**深度浅**（通常 < 10 层）、**总量小**（万级节点）→ 邻接表的"查询子树需要递归/多次查询"缺点在此时不构成瓶颈；一次 `SELECT * FROM nodes WHERE trashed_at IS NULL` 就能拿到全树（万级 × 约 200 字节 ≈ 2 MB，前端完全扛得住）。
- **移动成本最低**：移动一个子树 = 改一行 `parent_id`；对比路径前缀批量更新（嵌套集合模型需要改所有后代的路径）。
- 天然支持**软删除**（回收站）与**拖拽排序**。

**被否方案**：
- *嵌套集合（nested set）*：读子树一次查询搞定，但移动节点要重写所有后代的 `lft/rgt`，且插入位置计算易错。万级规模不值得。
- *纯路径字符串*（`path = 'a/b/c'`）：读子树方便，但移动节点要批量改所有后代路径，且路径即 ID → 违反 D2。

**防环约束**：移动节点前必须检查目标父节点**不是自己或自己的后代**（沿 parent_id 链向上回溯）。这条约束必须写进测试。

### D4 · 编辑器：分屏编辑 + 实时预览

**决策**：左侧 CodeMirror 6 源码编辑，右侧 markdown-it 渲染预览，支持"仅编辑 / 分屏 / 仅预览"三种模式切换，滚动同步。

**理由**：分屏是 Markdown 工具的事实标准形态（VSCode / Obsidian / Typora 都提供），实现复杂度远低于所见即所得，且不会引入"编辑器状态与文件内容不一致"这一类最难查的 bug。

### D5 · 全文检索：SQLite FTS5 + 应用层 CJK 预分词

**决策**：用 SQLite 内置的 **FTS5** 全文索引（已确认 rusqlite 的 `bundled` 构建启用了 `-DSQLITE_ENABLE_FTS5`），分词在**应用层预处理**：写入索引前对中日韩文字做"单字 + 相邻双字（bigram）"展开，查询时做同样的展开并用**短语查询**（phrase query）保证连续性。

**为什么必须自己预处理（这是最容易踩的坑）**：
SQLite FTS5 默认分词器 `unicode61` 把连续的 CJK 字符视为**一个 token**。于是 `"笔记软件"` 在索引里是 1 个 token，查询 `"笔记"` 永远匹配不上——中文全文检索会直接失效。

**索引文本示例**：

| 原文 | 写入索引的分词结果 |
| --- | --- |
| `笔记软件` | `笔 记 软 件 笔记 记软 软件` |
| `Rust 教程` | `Rust 教程`（拉丁文按原样，unicode61 天然分词正确） |
| `搜索` | `搜 索 搜索` |

**查询示例**：查 `笔记` → 分词为 `笔 记` → 用短语查询 `"笔 记"`（引号 = 必须连续出现）→ 只命中真正连续的"笔记"，不会命中"书笔记"这种误报。拉丁文走 `word*` 前缀匹配。

**被否方案**：
- *自写 FTS5 tokenizer*（rusqlite 的 `create_tokenizer` API）：能做得更精细，但要写 C 风格回调、受 feature 开关约束、还要处理索引兼容性 → 放二期优化，不进一期。
- *纯 LIKE 扫描*：万级库尚可，但没有倒排索引，库一大就卡。
- *外部搜索引擎（ tantivy / meilisearch）*：引入重型依赖，违背"轻量本地应用"定位。

### D6 · 回收站：物理移到 `.notehub/trash/`，DB 标记

**决策**：删除笔记/文件夹时，文件被**移动**到 `<vault>/.notehub/trash/`（不是删除），SQLite 记录 `trashed_at` 与 `orig_rel_path`；还原时移回原路径。

**理由**：物理移动让"撤销删除"变成一次普通的文件移动，不需要保留文件内容副本，也不怕 DB 丢了就找不回。默认保留 30 天后可自动清理。

### D7 · 双链与搜索的"跳转命中处"

**决策**：
- **双链**：`[[标题]]` / `[[标题|显示别名]]` 在渲染时解析为可点击链接；解析规则是"标题精确匹配优先，模糊匹配兜底并提示歧义"，解析结果缓存为 `标题 → node_id` 的映射表。
- **跳转命中处**：搜索结果点击后打开目标笔记，并用搜索词在编辑器里做高亮装饰（CodeMirror search decoration）并滚动到第一处命中；预览侧同时用 `<mark>` 标记命中片段（FTS5 的 `snippet()` 函数可直接生成带标记的片段）。

### D8 · 排序规则：固定可配置 + 手动排序为瞬态

**决策**：默认排序规则可配置（名称 / 创建时间 / 更新时间 / 手动）；"手动排序"只存 SQLite（标记为瞬态），提供设置项可将其持久化到侧车文件。

**理由**：笔记的同级手动排序是低频需求，为它引入"每次拖拽都要写盘"的复杂度不划算；但文件夹在库根的顺序通常是有意义的（如 `01-工作` `02-生活`），所以文件夹的排序持久化到侧车。

### D9 · 元数据对用户隐藏：编辑器只编辑正文（v0.4.0 新增）

**决策**：front-matter **不在编辑器里显示**。编辑器只加载**正文**；标题和标签改由界面上的「属性行」输入框编辑；front-matter 由**后端**保管——保存时后端从磁盘上的原文件取回 front-matter，合并后再写回。

**理由**（三个，都是实测踩出来的）：

1. **用户会误删它**。`---` 分隔符和 YAML 缩进都是"看得见就改得动"的东西，
   手滑删掉 `---` 之后，保存时整个元数据块被**重建**，
   用户自己写的 `custom_field:` 之类的字段**全部消失且无任何提示**。
2. **自动保存会让磁盘和编辑器对不上**。每次保存都要更新 front-matter 里的 `updated:`，
   于是"磁盘内容"永远比"编辑器内容"多一个字段 → 外部改动检测误判 → 静默重新载入 →
   **光标跳到页首**。
3. **正面收益**：编辑器里没有元数据，滚动同步的两边行号也就天然对齐了
   （此前编辑器是全文、预览是正文，整篇错位了 front-matter 那么多行）。

**被否掉的替代方案**：

| 方案 | 为什么否掉 |
| --- | --- |
| 继续在编辑器里显示 front-matter，靠判断逻辑兜底 | 判断逻辑挡不住"用户手滑"——被误删的字段是**已经不在文件里**了，后端无从恢复 |
| 做成一个可折叠的"元数据"区域 | 还是看得见，还是会被误删；只是把问题往后推 |
| 只读展示 + 单独弹窗编辑 | 弹窗比属性行重；标题标签是高频操作，不该每次都开窗 |

**代价与补位**：

- 代价：不能再手改 YAML（比如加一个应用不认识的字段）。
  补位：用户可以**直接用别的编辑器改文件**——应用监听到外部改动会重新读；
  自定义字段在保存时**原样保留**（§4.2 规则 1）。
- 代价：正文里如果本来就有 `---` 分隔线，容易被误认为 front-matter。
  补位：`parseFrontMatter` 只认**文件开头**的那一段，正文里的 `---` 一律当普通内容
  （有前端与后端两边的测试守着）。

---

## 3. 系统架构总览

```
┌──────────────────────────────────────────────────────────────────────┐
│  前端 (React + TypeScript, 运行在 WebView 中)                        │
│                                                                      │
│  ┌────────────┐  ┌──────────────┐  ┌────────────┐  ┌─────────────┐  │
│  │ TreePanel  │  │  EditorPane  │  │ PreviewPane│  │ SearchPanel │  │
│  │ 目录树     │  │ CodeMirror 6 │  │ markdown-it│  │ 搜索/标签   │  │
│  └─────┬──────┘  └──────┬───────┘  └─────┬──────┘  └──────┬──────┘  │
│        └───────────────┴────────────────┴────────────────┘          │
│                              │ Zustand Store                         │
│                     ┌────────▼─────────┐                            │
│                     │  api/client.ts   │  ← 类型化的 IPC 封装        │
│                     └────────┬─────────┘                            │
└──────────────────────────────┼───────────────────────────────────────┘
                               │  Tauri IPC (invoke)
┌──────────────────────────────▼───────────────────────────────────────┐
│  后端 (Rust, src-tauri)                                              │
│                                                                      │
│  commands/  ── 参数校验(DTO) ──▶ services/ ──▶ 领域逻辑             │
│  (薄层)                          │                                  │
│                                  ├── fs/    文件读写、扫描、监听      │
│                                  ├── db/    SQLite + FTS5 仓储       │
│                                  └── sync/  索引协调器(单一写入口)   │
│                                       │                              │
│                                       ▼                              │
│                                    AppState                         │
│                             (Mutex<Inner> + 写队列)                  │
└──────────────────────────────┬───────────────────────────────────────┘
                               │ 文件系统读写
┌──────────────────────────────▼───────────────────────────────────────┐
│  Vault（用户目录，Git 友好）                                          │
│   我的笔记/                                                            │
│     ├─ .gitignore                 ← 应用自动维护：排除索引/日志/回收站    │
│     ├─ 工作/                ← 普通文件夹                                │
│     │   ├─ 周报.md          ← 普通 Markdown 文件                      │
│     │   └─ .notehub/meta.json  ← 侧车：文件夹 ID/图标/排序            │
│     ├─ 读书笔记/                                                          │
│     └─ .notehub/               ← 应用自己的地盘（D1）                  │
│         ├─ index.db            ← SQLite 索引（可随时删了重建）         │
│         ├─ notehub.log         ← 应用日志（控制台 + 文件双写）         │
│         └─ trash/              ← 回收站（D6）                          │
│                                                                       │
│  应用数据目录（%APPDATA%/com.notehub.desktop/）                        │
│   └─ settings.json             ← 应用级设置（回收站保留期等）          │
└───────────────────────────────────────────────────────────────────────┘
```

**分层职责铁律**：

| 层 | 允许做 | 禁止做 |
| --- | --- | --- |
| `commands/` | 解析入参、调 service、包装错误 | 写 SQL、写文件、含业务判断 |
| `services/` | 编排业务流程、事务边界 | 直接暴露 rusqlite 类型、直接拼路径 |
| `fs/` `db/` | 各自的原子操作 | 跨层调用 |
| 前端 `api/client.ts` | 调用 invoke、转换类型 | 任何业务规则判断 |

---

## 4. 数据模型

### 4.1 SQLite Schema（完整）

```sql
-- ===== 全局 PRAGMA =====
PRAGMA journal_mode = WAL;          -- 读写并发：写不阻塞读
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;         -- 5 秒内拿不到锁就报错，不无限等待
PRAGMA synchronous = NORMAL;        -- WAL 下 NORMAL 足够安全且更快

-- ===== 节点表：目录与笔记统一建模 =====
CREATE TABLE IF NOT EXISTS nodes (
    id            INTEGER PRIMARY KEY,          -- 内部自增键，仅用于 SQL 内部关联
    uid           TEXT    NOT NULL UNIQUE,      -- UUID v7，对外唯一标识（D2）
    parent_uid    TEXT    REFERENCES nodes(uid) ON DELETE CASCADE,
    kind          INTEGER NOT NULL,             -- 0=文件夹 1=笔记
    title         TEXT    NOT NULL DEFAULT '',  -- 显示标题
    slug          TEXT    NOT NULL DEFAULT '',  -- 文件名主干（不含扩展名）
    rel_path      TEXT    NOT NULL UNIQUE,      -- 相对 Vault 根的正斜杠路径
    sort_order    INTEGER NOT NULL DEFAULT 0,   -- 同级排序（瞬态）
    created_at    INTEGER NOT NULL,             -- Unix 毫秒
    updated_at    INTEGER NOT NULL,
    content_hash  TEXT,                         -- 正文的 sha256（增量索引判定）
    body_len      INTEGER NOT NULL DEFAULT 0,   -- 正文字数（用于列表摘要）
    file_mtime    INTEGER NOT NULL DEFAULT 0,   -- 文件修改时间（毫秒）
    file_size     INTEGER NOT NULL DEFAULT 0,   -- 文件字节数
    fm_json       TEXT,                         -- 解析后的 front-matter(JSON)
    trashed_at    INTEGER,                      -- 非空 = 在回收站
    orig_rel_path TEXT,                         -- 入回收站前的原路径（还原用）
    is_starred    INTEGER NOT NULL DEFAULT 0,   -- 书签
    is_expanded   INTEGER NOT NULL DEFAULT 0,   -- 树的展开状态（瞬态）
    CHECK (kind IN (0, 1))
);
-- 说明：`file_mtime` / `file_size` 是实现时补的两列，
-- 用来做扫描器的"快速路径"：两者都没变就跳过读文件，
-- 否则几千个文件每次扫描都要全读一遍，代价太大。

CREATE INDEX IF NOT EXISTS idx_nodes_parent  ON nodes(parent_uid, sort_order);
CREATE INDEX IF NOT EXISTS idx_nodes_trashed ON nodes(trashed_at);
CREATE INDEX IF NOT EXISTS idx_nodes_kind    ON nodes(kind, trashed_at);

-- ===== 标签 =====
CREATE TABLE IF NOT EXISTS tags (
    id   INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE                  -- 归一化：去首尾空格 + 小写
);
CREATE TABLE IF NOT EXISTS node_tags (
    node_uid TEXT    NOT NULL REFERENCES nodes(uid) ON DELETE CASCADE,
    tag_id   INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (node_uid, tag_id)
);
CREATE INDEX IF NOT EXISTS idx_node_tags_tag ON node_tags(tag_id);

-- ===== 全文索引（FTS5 外部内容表模式）=====
-- fts_doc 是 FTS5 的"内容源"表；note_fts 只存倒排索引，体积小
CREATE TABLE IF NOT EXISTS fts_doc (
    id    INTEGER PRIMARY KEY,   -- 与 nodes.id 对应
    title TEXT NOT NULL,
    body  TEXT NOT NULL,
    tags  TEXT NOT NULL
);
CREATE VIRTUAL TABLE IF NOT EXISTS note_fts USING fts5(
    title, body, tags,
    content='fts_doc',
    content_rowid='id',
    tokenize = "unicode61 remove_diacritics 2"
);

-- FTS5 外部内容表模式要求用触发器手动同步三个操作
CREATE TRIGGER IF NOT EXISTS fts_ai AFTER INSERT ON fts_doc BEGIN
    INSERT INTO note_fts(rowid, title, body, tags) VALUES (new.id, new.title, new.body, new.tags);
END;
CREATE TRIGGER IF NOT EXISTS fts_ad AFTER DELETE ON fts_doc BEGIN
    INSERT INTO note_fts(note_fts, rowid, title, body, tags)
    VALUES ('delete', old.id, old.title, old.body, old.tags);
END;
CREATE TRIGGER IF NOT EXISTS fts_au AFTER UPDATE ON fts_doc BEGIN
    INSERT INTO note_fts(note_fts, rowid, title, body, tags)
    VALUES ('delete', old.id, old.title, old.body, old.tags);
    INSERT INTO note_fts(rowid, title, body, tags) VALUES (new.id, new.title, new.body, new.tags);
END;

-- ===== 全文检索使用记录（最近搜索词/命中数，可选）=====
CREATE TABLE IF NOT EXISTS search_history (
    id      INTEGER PRIMARY KEY,
    term    TEXT NOT NULL,
    hits    INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
);

-- ===== schema 版本（迁移用）=====
CREATE TABLE IF NOT EXISTS schema_meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
```

> **为什么 FTS5 用"外部内容表"模式**：`content='fts_doc'` 表示 FTS5 不自己存正文，只存倒排索引，正文仍在普通表里。这样重建索引时只需重建 `fts_doc` + 触发 `fts_ai`，而不是从 FTS5 内部表里捞数据，也避免了 FTS5 内部表被外部直接写入导致索引损坏。

### 4.2 Front-matter 规范

笔记文件格式（YAML front-matter = 文件开头被 `---` 包住的元数据块）：

```markdown
---
id: 0193f2c1-7a4b-7e8d-9f01-2b3c4d5e6f70   # UUID v7，节点标识（D2）
title: Tauri 学习笔记                        # 显示标题
tags: [rust, tauri, 桌面应用]                 # 标签（F5）
aliases: [Tauri笔记]                          # 双链的别名（D7）
created: 2026-12-26T21:00:00+08:00
updated: 2026-12-26T21:41:00+08:00
starred: false                                # 书签
custom_field: 任意值                         # 用户自定义字段，应用必须原样保留
---

# 正文从这里开始

支持 **加粗**、[[双向链接]]、```代码块```。
```

**规则**：
1. **应用永不丢弃未知字段**——解析用 `serde_norway::Mapping`（保序），写回时保留原字段与顺序（`serde_yaml` 已归档，YAML 库选 `serde_norway`）。
2. **无 front-matter 的文件也能正常打开**，此时在首次保存时补写 `id`。
3. `title` 缺失时，取正文首个 `# 一级标题`；再退化为文件名。
4. `tags` 支持两种写法：`tags: [a, b]` 与多行 `tags:\n  - a\n  - b`，读取时统一归一化。
5. **front-matter 不在编辑器里显示**（v0.4.0 起）。用户改标题和标签走编辑器上方的「属性行」，
   前端只把**正文**交给后端，后端负责合并 front-matter 并写盘。详见 §6.2 与 §9.3。

#### 为什么 front-matter 要对用户隐藏

front-matter 是**给程序看的**元数据（`id` / `title` / `tags` / 时间戳 / 用户自定义字段）。
把它暴露在编辑器里有两个具体的坏处：

1. **用户会手滑删掉它**。`---` 分隔符、字段缩进、YAML 语法都是"看得见就改得动"的东西，
   用户一个不小心删掉 `---`，保存时整个元数据块会被**重建**——
   用户自己写的 `custom_field:` 之类的字段**全部消失**，而且**没有任何提示**。
2. **自动保存会让磁盘内容和编辑器内容对不上**。每次自动保存，后端都要更新 front-matter 里的
   `updated:` 时间戳，于是"磁盘上的内容"永远比"编辑器里的内容"多一个字段。
   外部改动检测一比对就会误判为"有外部修改"，进而静默重新载入——
   而静默重新载入会把光标甩回文档开头（§5.4、§9.3）。

代价是"以前能靠手改 front-matter 改标题和标签"这件事没了，
所以新增了「属性行」组件来承接（§9.3）。

**隐藏之后谁负责什么**：

| 角色 | 负责什么 |
| --- | --- |
| 用户 | 只写正文；标题和标签通过「属性行」输入框改 |
| 前端 | 只把**正文**（外加可选的 title / tags）发给后端；保存时另存 `frontMatter` 原文用于「另存为」 |
| 后端 | 从磁盘上的原文件读 front-matter → 合并应用管理的字段（`id` / `updated`）→ 序列化 → 原子写回 |

**坏 YAML 的处理**：如果原文件的 front-matter **本身就不是合法 YAML**
（比如用户手写时少了个引号），后端**不重建**它，而是把原文照抄进新文件（`fs::parser::serialize_raw`）。
理由很直接：宁可留着一段坏 YAML 让用户自己修，也不要悄悄把他没看懂的东西换掉。
这种文件在索引里拿不到 `title` / `tags`（扫描器会退化成用文件名），但**节点 id 不会漂移**——
扫描器此时沿用库里已有的 uid。

### 4.3 素材（图片）约定（v0.5.0 新增）

笔记里可以放图片。图片本身是**二进制文件**，不进 Markdown；
Markdown 里只留一行引用。

```
<vault>/
├─ 工作/
│  ├─ 周报.md                     正文里写 ![](assets/图 1.png)
│  └─ assets/                     笔记旁边的素材目录
│     └─ 图 1.png
```

**引用写的是相对路径**，基准是**这篇笔记所在目录**：

| 笔记在哪 | 图片引用 | 实际文件 |
| --- | --- | --- |
| `工作/周报.md` | `assets/图 1.png` | `工作/assets/图 1.png` |
| `周报.md`（库根） | `assets/图 1.png` | `assets/图 1.png` |

**为什么是"同级 assets/"而不是"库根 assets/"**

- 相对路径最短最好读：`assets/x.png` 一眼就知道指哪个文件；
- **移动整个文件夹时图片跟着走**，引用不用改；
- 不用给全库所有图片起全局唯一的名字。

这也是 VS Code 的 Markdown 默认约定，用户不用额外学习。

**文件名规则**

- 只接受图片扩展名：`png / jpg / jpeg / gif / webp / bmp / avif / ico / svg`；
- 文件名会被**清洗**：去掉目录成分（`../../x.png` → `x.png`）、替换掉 Windows 非法字符；
- **同名不覆盖**：`图 1.png` 已有就存成 `图 1-1.png`、`图 1-2.png`；
- 单个文件上限 20 MiB。

**`assets/` 目录不进索引**：它不是笔记，扫描器会跳过（只扫 `.md`）。
它也**不进回收站**——删笔记时图片会留在原地（用户还能从磁盘上找回）；
这是一个已知的取舍，见 §15 Q14。

**导入导出**：导出 ZIP 时，笔记**同级**的 `assets/` 目录会**整个**跟着打包（目录结构不变）；
导入时图片会落到和 Markdown 引用匹配的位置上。若导入时文件名冲突被加序号，
应用会**回头改写笔记里的引用**，不让图片变成死链。

### 4.4 Vault 目录约定

```
<vault>/
├─ .gitignore                   自动维护：把索引/日志/回收站排除出版本库
├─ 工作/                          普通文件夹
│   ├─ 周报.md
│   ├─ assets/                     笔记旁边的素材目录（图片，见 §4.3）
│   │  └─ 图 1.png
│   └─ .notehub/
│      └─ meta.json               侧车：{"id":"...","icon":null,"order":3}
├─ 读书笔记/
│   └─ 《Rust 程序设计》.md
└─ .notehub/                      库级：应用自己的地盘
   ├─ meta.json                  库根侧车（库级设置，如顶层排序）——用户数据，要提交
   ├─ index.db                   索引数据库 ——派生数据，不提交
   ├─ index.db-wal               SQLite 预写日志 ——不提交
   ├─ index.db-shm               SQLite 共享内存 ——不提交
   ├─ notehub.log                应用日志 ——不提交
   └─ trash/                     回收站（D6）——不提交
      └─ 0193f2c1....md
```

**库根 `.notehub/` 里两类文件的区别**（D1 展开）：

| 文件 | 性质 | 进 Git 吗 |
| --- | --- | --- |
| `index.db` / `-wal` / `-shm` | 索引（派生数据，每台设备不同） | **否** |
| `notehub.log` | 日志（每台设备不同） | **否** |
| `trash/` | 回收站（临时垃圾） | **否** |
| `meta.json` | **用户数据**（文件夹的稳定 UUID、图标、排序） | **是** |

应用打开库时会**自动在库根维护一份 `.gitignore`**（`fs::gitignore`），把这三类排除掉。
规则用标记行框起来，只替换自己那一段，**绝不覆盖用户已有的 `.gitignore` 规则**。

**扫描时跳过的路径**（不进入目录树、不进索引）：
`.notehub/`、`.git/`、`.obsidian/`、`.trash/`、以 `.` 开头的隐藏项、`node_modules/`、以及所有非 `.md` 文件（图片等附件按原样保留在 Vault 中，但不被当作节点管理）。

> ⚠️ **`.notehub/` 被跳过这件事现在多了一层含义**：
> 索引库和日志都在这个目录里。如果文件监听器不排除它，
> 应用每写一次索引就会触发一次重新扫描，形成死循环。
> 过滤条件见 `fs::watcher::is_app_meta_path`（只排除**库根**这一层，
> 子文件夹里的 `.notehub/meta.json` 是用户数据，不排除）。

**文件名安全规则**：
- 标题 → 文件名时，需要清洗：移除 `\ / : * ? " < > |` 等 Windows 非法字符，替换为 `-`；
- 保留原标题在 front-matter 的 `title` 字段里（文件名只是"显示用 slug"）；
- 同一目录下同名文件自动追加 ` (2)`、` (3)` 后缀。

---

## 5. 索引同步机制

这是整个应用最复杂的部分。核心矛盾：**文件系统是唯一数据源，但 UI 需要一个快速的树和搜索**。

### 5.1 三层同步

```
第 1 层：启动全量扫描
   walkdir 遍历 Vault → 与 SQLite 比对 → 补齐差异
   用时目标：1 万节点 < 3s（实测指标）

第 2 层：运行时文件监听
   notify crate 监听 Vault → 事件去抖 300ms → 增量处理
   用时目标：单文件变更 < 50ms 入库

第 3 层：显式重建
   用户点"重建索引" → 清空派生表 → 重新全量扫描
   用于索引损坏 / 换机器 / 大批量外部改动
```

### 5.2 单个文件的判定逻辑

```rust
// 伪代码：判定磁盘文件与索引记录的关系
match db.find_by_rel_path(rel_path) {
    None => {
        // 新增节点
        let meta = parse_front_matter(file)?;
        let uid = meta.id.unwrap_or_else(|| {
            let new_uid = Uuid::now_v7();
            if settings.write_back_ids {   // D2：回写 UUID
                write_id_into_file(file, new_uid)?;
            }
            new_uid
        });
        index.insert_node(uid, rel_path, meta, content_hash)?;
    }
    Some(existing) => {
        // 用 (mtime, size) 做快速筛，再用 content_hash 确认，避免无谓的全文解析
        if existing.mtime == stat.mtime && existing.size == stat.size {
            return;                       // 未变化，跳过
        }
        let content = read(file)?;
        let hash = sha256(content);
        if hash == existing.content_hash {
            db.touch_mtime(existing)?;     // 内容没变，只更新时间戳
            return;
        }
        index.update_node(existing, content, hash)?;
    }
}
```

### 5.3 自写事件抑制（重要）

应用自己保存笔记 → 触发文件监听 → 又触发一次索引更新 → 可能又写盘 → **事件风暴**。

**对策（三重保险）**：
1. **哈希幂等**：索引更新前后比较 `content_hash`，相同直接跳过 —— 这条让整个循环天然收敛。
2. **自写登记簿**：应用写入文件前，把 `(path, hash)` 登记到 `SelfWriteRegistry`；监听到事件时若命中登记簿则消费掉该条目并跳过。
3. **串行化写入**：所有文件写入 + 索引更新都在**同一把全局写锁**下执行（见 5.5）。

### 5.4 外部修改的处理

用户在 VSCode 里改了一篇笔记：
- 监听器捕获事件 → 重新解析 → 更新索引 → **向前端推送 `tree-changed` 事件**；
- 前端收到事件后把**当前打开的那篇笔记**重新读一遍，和内存里的两个副本比较：

  | 磁盘内容 | 编辑器内容 | 结论 | 动作 |
  | --- | --- | --- | --- |
  | == 已保存内容 | 任意 | 没有外部改动（**包括应用自己刚保存完**） | 什么都不做 |
  | != 已保存内容 | == 已保存内容 | 外部改了，但**用户没有未保存的改动** | **静默重新载入**（覆盖不了任何人的劳动成果，不必打扰用户） |
  | != 已保存内容 | != 已保存内容 | **两边都改过了** | **弹冲突对话框**，不静默覆盖用户的未保存编辑（否则会丢数据） |

> **比的是"正文"，不是整篇文件**（v0.4.0 改过）。
> 这里的"磁盘内容"指的是 `parseFrontMatter(note.content).body`，
> "已保存内容"指的是 `editorStore.savedContent`——两者都只是正文。
>
> 为什么必须这样：自动保存会更新 front-matter 里的 `updated:`，
> 如果拿**整篇文件**去比，应用每保存一次都会把自己判成"外部改动" →
> 静默重新载入 → 编辑器整篇被替换、光标被甩回开头。
> 这就是"编辑时光标会跳转到页首"的根因（§9.3）。
>
> 副作用（已知并接受）：**只改了 front-matter、外部没改正文**的情况不会提示。
> 但标题和标签仍然会通过 `tree-changed` 刷新到树上，不影响信息传达。

**静默重新载入时保留光标位置**
重新载入会整篇替换文档，替换后要把光标**夹回新文档的长度范围内**（`Math.min(anchor, limit)`），
而不是像"打开新笔记"那样归零——静默重载发生在用户正看着屏幕的时候，
把光标扔回开头等于让用户刚找到的位置白找。
（切换笔记则仍然归零：打开新笔记从头开始，符合直觉。）

**冲突对话框的三个选项**（实现见 `src/components/common/ConflictDialog.tsx`）：

| 选项 | 做什么 | 代价 | 定位 |
| --- | --- | --- | --- |
| 重新载入 | 放弃编辑框里那份，用磁盘上的最新内容 | 用户未保存的改动没了 | 普通色 |
| 保留我的（覆盖磁盘） | 把编辑框里那份写回磁盘 | VSCode 那边改的东西被覆盖 | **危险色**（红色） |
| 另存为… | 把编辑框里那份写到**另一个文件** | 需要用户选个新路径 | **主推**（蓝色，唯一不丢任何东西的选项） |

- 按 Esc **什么都不做**（对话框留着）——冲突不是"取消一下就算了"的事，误触会丢数据。
- 冲突期间**暂停自动保存**（`useAutoSave` 会看 `uiStore.conflict`），
  否则自动保存会在用户还没决定之前就把某一版写回磁盘，把"冲突"变成"静默覆盖"。
- **"重新载入"必须走"请求 + 回执"模式**：
  编辑器（CodeMirror 的文档）才是真相，store 里的 `content` 只是它的镜像。
  直接改镜像的话，屏幕上的编辑器纹丝不动，用户敲一下键盘外部改动就被冲掉了。
  所以流程是 `requestExternalContent(内容)` → `EditorPane` 真正替换文档 →
  `applyExternalContent(内容)` 把镜像同步回去。

### 5.5 并发模型

```
AppState {
    db:        Mutex<Connection>,        // 写操作串行
    writer:    tokio::sync::Mutex<()>,   // 写锁：文件写 + 索引更新 一起加
    events:    broadcast::Sender<AppEvent>,
    selfwrite: Mutex<HashSet<(PathBuf, String)>>,
}
```

- **单一写入口**：所有会改文件的操作（保存、重命名、移动、删除、导入）都走 `sync::Coordinator`，它持写锁保证"改文件"和"改索引"是一个原子语义单元。
- **读并发**：SQLite WAL 模式下读不阻塞写；树的读取用只读连接。
- **SQLite 连接**：单写连接 + `busy_timeout=5000`。万级数据的本地应用不需要连接池。

---

## 6. 核心业务流程

### 6.1 新建笔记

```
前端                          后端                          文件系统
 │  create_note(parent_uid, "新笔记")                       │
 │ ──────────────────────────▶ │                            │
 │                             │ 1. 生成 uid = uuid_v7()     │
 │                             │ 2. 生成 slug = "新笔记"     │
 │                             │    同名检测 → "新笔记 (2)"   │
 │                             │ 3. 构造 front-matter      │
 │                             │    (id/title/tags/created) │
 │                             │ 4. 原子写文件 ────────────▶ │ 新建 xxx.md
 │                             │ 5. 插入 nodes + fts_doc    │
 │                             │ 6. 广播 tree-changed      │
 │ ◀────────────────────────── │                            │
 │  返回 NodeDto(uid, title…) │                            │
```

**原子写**（Windows 特别注意）：`std::fs::rename` 在 Windows 上**不能覆盖已存在的目标文件**。因此写文件采用：
```
写 <slug>.md.tmp → fs::remove_file(目标) → fs::rename(tmp, 目标)
```
风险窗口在微秒级；若第二步失败则把旧内容回滚。更稳妥的方案是调用 Windows 的 `MoveFileExW(MOVEFILE_REPLACE_EXISTING)`（通过 `windows-sys` crate），二期可做。**测试必须覆盖"覆盖保存已有笔记"这一路径**。

### 6.2 保存笔记（自动保存 + Ctrl+S）

前端：编辑内容 → 停止输入 800ms（或 Ctrl+S / 失焦）→ `save_note(uid, body, title?, tags?)`。

**`body` 是正文，不含 front-matter**（v0.4.0 起）。

后端 `services/note_service.rs::save_note`：
1. **读磁盘上原文件的 front-matter**（不是从传进来的内容里解析——传进来的只有正文）；
2. 应用管理的字段（`id` / `updated`）由应用覆盖，**其余字段原样保留、顺序不变**；
3. 若原文件的 front-matter 是**非法 YAML** → 走 `serialize_raw` **原文照抄**，不重建；
4. 若原文件**根本没有** front-matter → 新建一个（只带 `id` / `title` / `tags` / 时间戳）；
5. `title` / `tags` 参数不为 `None` 时覆盖 front-matter 里的对应字段（属性行改标题标签走这条）；
6. 序列化 → **原子写**文件（先写临时文件再 rename，避免写到一半断电留下半个文件）；
7. 更新索引：`title`、`tags`、`content_hash`、`body_len`、`updated_at`、FTS；
8. 返回新的 `NodeDto`，前端更新树上的标题与标签显示。

> **为什么第 1 步要读原文件**
>   以前是把「整篇内容」交给后端、后端自己拆 front-matter 再合并。
>   现在前端只传正文，后端就只可能从磁盘上把 front-matter 找回来——
>   这样"用户误删 `---`"和"自动保存更新 `updated:`"这两类问题**在结构上就不可能发生**，
>   而不是靠一层层的判断去补救。

**冲突处理**：若磁盘文件的 `content_hash` 与数据库记录不一致（说明有外部修改），返回 `AppError::Conflict`，前端弹出"重新载入 / 覆盖 / 另存为"三选一。
注意这里的哈希比的是**正文**，不是整篇文件——否则应用自己更新 `updated:` 都会把自己判成冲突（§5.4）。

### 6.3 重命名 / 移动（拖拽）

```
rename_node(uid, new_title):
  1. 清洗 new_title → 新 slug
  2. 计算目标路径 = 父目录 + "/" + 新 slug + ".md"
  3. 同名冲突检测 → 报错或自动加后缀
  4. fs::rename(旧路径, 新路径)
  5. 更新 nodes.rel_path / slug / title
  6. 若节点是文件夹 → 更新所有后代的 rel_path（路径前缀替换）
  7. 广播 tree-changed

move_node(uid, new_parent_uid, index):
  1. 防环检查：new_parent_uid 不能是 uid 本身，也不能是 uid 的后代
     （沿 parent 链向上回溯比对 uid）
  2. 计算新路径 = 新父路径 + "/" + slug
  3. fs::rename
  4. 更新 parent_uid + sort_order + 所有后代 rel_path
  5. 广播 tree-changed
```

**批量移动**：拖拽多选时，逐个执行并收集错误，最后一次性报告"3 项成功，1 项失败（原因）"。

### 6.4 删除与还原

```
delete_to_trash(uid):
  1. 若是文件夹 → 整个目录树移到 <vault>/.notehub/trash/<uid>/
     （文件夹本身在 SQLite 里是节点，trash 里只是一个目录名）
  2. 若是笔记 → 移动文件到 <vault>/.notehub/trash/<uid>-<slug>.md
  3. 更新该子树所有节点：trashed_at = now, orig_rel_path = 原路径
  4. 从 FTS 移除（删除 fts_doc 行，触发器同步）
  5. 广播 tree-changed

restore_from_trash(uid):
  1. 目标路径 = orig_rel_path；若已被占用 → 加 " (2)" 后缀并提示
  2. 移回文件 → 清空 trashed_at / orig_rel_path
  3. 重新入索引与 FTS
```

**清空回收站**：物理删除 `.notehub/trash/` 下的内容 + 清理 DB 记录（INV-3：只有这一步会真删用户文件，必须二次确认）。

**保留期自动清理**（`purge_expired_trash(vault, db, retention_days)`）：

```
1. retention_days == 0（"永不"）→ 直接返回 0，一个文件都不动
2. 查出所有 trashed_at 早于「现在 − retention_days」的节点
3. 逐个物理删除（先删磁盘文件，再删 DB 行；FTS 靠触发器同步）
4. 返回清理条数
```

两个容易出错的点：

- **删文件夹时，子节点也会被级联删掉**：`nodes.parent_uid` 上有 `ON DELETE CASCADE`，
  所以"累加每条 `DELETE` 的影响行数"会**少算**。返回计数按 `expired.len()` 算才对。
  （这个 bug 是被集成测试"清理时文件夹里的笔记一起清掉"抓出来的。）
- **先删磁盘再删 DB**：反过来的话，DB 行没了但文件还在，磁盘上会留下"查无此节点"的孤儿文件。

### 6.5 导入导出

| 方向 | 格式 | 行为 |
| --- | --- | --- |
| 导出单篇 | `.md` | 去掉应用私有字段？**否**——原样导出（含 front-matter），保证往返一致 |
| 导出子树 | `.zip` | 保留目录结构；每个文件原样打包 |
| 导出全库 | `.zip` | 整库打包，附 `manifest.json`（版本、导出时间、文件清单与 hash） |
| 导入 `.md` | — | 复制到目标目录；若 `id` 与已有笔记冲突 → 生成新 id 并重写文件，同时把**双链引用重映射**到新 id |
| 导入 `.zip` | — | 解包到目标目录，按 manifest 校验；同上处理 id 冲突 |

**id 冲突处理策略**（导入时）：默认**生成新 id**（导入的副本是独立笔记），并重写导入文件内的 `id:`；用户可以选择"保留原 id 并跳过冲突文件"。

### 6.6 双链解析

```
[[标题]]        → 精确匹配 title
[[标题|别名]]   → 显示别名，链接目标仍为 标题
[[#标题]]       → 视为当前文档内的标题锚点
```

解析流程：
1. 后端维护 `标题 → uid` 的反向索引（从 nodes.title 实时查，或建一个 `title_index` 视图）；
2. 渲染时（前端 markdown-it 插件）遇到 `[[...]]` 调用 `resolve_wikilink(title)`；
3. 后端返回 `{ uid, title, exists }`：
   - 精确命中 1 个 → 正常链接
   - 命中多个（同名）→ 链接到最近更新的那个，前端显示"存在 3 个同名笔记"的提示
   - 未命中 → 显示为"未创建"样式，点击弹出"创建该笔记"提示

### 6.7 全文搜索

```sql
-- 标题与正文都用短语查询（中文），拉丁文用前缀匹配
SELECT n.uid, n.title, n.rel_path,
       snippet(note_fts, 1, '<mark>', '</mark>', '…', 16) AS frag,
       bm25(note_fts) AS score
FROM note_fts
JOIN nodes n ON n.id = note_fts.rowid
WHERE note_fts MATCH ?1
  AND n.trashed_at IS NULL
ORDER BY score
LIMIT 50;
```

**索引侧与查询侧用不同规则（实现时修正的关键点）**：

| 侧 | 规则 | 例子 |
| --- | --- | --- |
| 索引 | 存「单字 + 相邻双字」 | `"笔记软件"` → `笔 记 软 件 笔记 记软 软件` |
| 查询 | 用**双字序列**做短语 | 查 `"笔记软件"` → `"笔记 记软 软件"` |

**为什么查询侧不能用「单字 + 双字」整体做短语？**
假设文档内容是"笔记本"，索引流是 `笔 记 本 笔记 记本`。
若查询用 `"笔 记 笔记"`，FTS5 要求这三个 token **连续出现**，
而实际流里 `笔记` 前面隔着 `本` → **匹配不上，漏召回**。
而只用双字序列 `"笔记"` 去匹配，索引里正好有 `笔记` 这个 token → 命中；
文档里若只有"记本"没有"笔记"，索引里压根不存在 `笔记` 这个双字 → 也不会误命中。

查询串构造示例：
```
用户输入："笔记 搜索"
  → CJK 段切分：["笔记", "搜索"]
  → 每个 CJK 段转成双字短语：["笔记", "搜索"]
  → 构造 MATCH 串：'"笔记" AND "搜索"'

用户输入："笔记软件"
  → 双字序列：笔记 / 记软 / 软件
  → MATCH 串：'"笔记 记软 软件"'

用户输入："rust"
  → 拉丁文用前缀匹配：'"rust"*'
```

> **MATCH 串的转义**：用户输入里若含 `"`、`*`、`:` 等 FTS5 语法字符，必须剥离或转义，否则会引发语法错误或意外的全表匹配。**必须写转义函数并为它写单元测试**——这是最容易出线上 bug 的地方。

### 6.8 插入图片（v0.5.0 新增）

```
前端                          后端                          文件系统
 │  save_asset(uid, "图 1.png", base64)                     │
 │ ──────────────────────────▶ │                            │
 │                             │ 1. 查 uid → 笔记的 rel_path │
 │                             │ 2. 算 assets 目录：         │
 │                             │    <笔记所在目录>/assets/    │
 │                             │ 3. 清洗文件名 + 去重        │
 │                             │    （图 1.png → 图 1-1.png） │
 │                             │ 4. 原子写 ─────────────────▶ │ assets/图 1.png
 │                             │ 5. 返回 AssetDto            │
 │ ◀────────────────────────── │    { rel_path: "assets/图 1.png" }
 │  在光标处插入 ![](assets/图 1.png)                        │
```

**为什么插入的是 Markdown 文本**：笔记是**纯 Markdown 文件**（D1）。
图片在文件里就只是一行 `![](assets/图 1.png)`，
用任何别的编辑器打开这个文件，图片照样在；提交进 Git 也不会多出一堆二进制。

**粘贴 / 拖拽的拦截**（`src/components/editor/imageDrop.ts`）：
CodeMirror 的 DOM 事件处理函数必须**同步**返回（"要不要阻止默认行为"得在事件那一刻决定），
所以真正耗时的活（读文件 → 存盘 → 插入）放到后台异步做，事件处理函数只负责"拦下来 + 记下位置"。

### 6.9 读取图片：自定义协议 `nhasset://`（v0.5.0 新增）

图片**读取**不走命令通道（`invoke`），而是走一条**自定义 URI 协议**：

```
预览区要显示 <img src="assets/图 1.png">
   │
   │  前端把相对路径解析成库内相对路径，再拼成协议 URL：
   │    http://nhasset.localhost/assets/%E5%9B%BE%201.png
   ▼
WebView2 发起请求 → Tauri 转交给 Rust 的协议处理函数
   │
   │  后端：
   │   1. 百分号解码 → "assets/图 1.png"
   │   2. 只接受图片扩展名（.md 之类一律拒绝）
   │   3. resolve_existing_under(库根, 路径)
   │      —— 拒绝绝对路径、拒绝 ".."、canonicalize 后确认仍在库根下
   │   4. 读文件 → 返回字节，带 Content-Type + nosniff + 严格 CSP
   ▼
浏览器把字节解码成图像显示出来
```

**为什么不用 Tauri 内置的 `asset` 协议**：它要额外拉一个 `http-range` crate，
而本机的离线 cargo 缓存里没有——一加依赖 `cargo build --offline` 就直接失败。
自己写一个只要几十行，而且**安全检查完全在我们手里**。

**安全边界全在 Rust 这一侧**（前端那道只是为了让用户看懂"为什么显示不出来"）：

| 检查 | 挡掉什么 |
| --- | --- |
| 只接受图片扩展名 | 防止用这个协议去读笔记（`.md`）、读配置 |
| `resolve_existing_under` | `../` 穿越、绝对路径、符号链接逃逸 |
| `X-Content-Type-Options: nosniff` | 防止浏览器"猜"类型，把图片当脚本执行 |
| 严格 CSP + `sandbox` | 即使有人直接把这个 URL 打开当网页，SVG 里的脚本也执行不了 |

**协议回调是同步的**，所以库根路径在**开库时**就缓存到一份 `Mutex` 里
（协议处理时只读它，读锁极短）。不去碰全局状态里那把锁——
那个锁在别的命令正在跑的时候会被占着，在这里等锁有死锁风险。

**触发时机**：**打开笔记库时**（`open_vault_impl` 末尾）。应用不一定常驻，
靠"开库时清一次"既省事又保证用户一打开应用就会跑到；
也可以在设置面板里点「立即清理过期条目」手动触发。

---

## 7. 模块划分与目录结构

```
notehub/
├─ DESIGN.md                      ← 本文档
├─ README.md
├─ package.json                   前端依赖（pnpm）
├─ vite.config.ts
├─ src/                           前端
│  ├─ main.tsx                    React 挂载点
│  ├─ App.tsx                     顶层布局与全局装配
│  ├─ api/
│  │  ├─ client.ts                类型化 IPC 封装（所有 invoke 集中在此）
│  │  └─ types.ts                 与后端 DTO 对应的 TS 类型
│  ├─ store/                      Zustand（每个 store 一个"关注点"）
│  │  ├─ treeStore.ts             树数据 + 展开状态 + 选中项
│  │  ├─ editorStore.ts           当前笔记、脏状态、自动保存
│  │  ├─ uiStore.ts               面板开合、Toast、当前选中节点
│  │  ├─ searchStore.ts           搜索词与结果
│  │  ├─ tagStore.ts              标签筛选
│  │  ├─ dragStore.ts             拖拽过程中的临时状态
│  │  ├─ wikilinkStore.ts         标题 → uid 映射缓存（双链用）
│  │  ├─ recentStore.ts           最近打开列表
│  │  ├─ commandStore.ts          命令面板的开关状态
│  │  ├─ settingsStore.ts         应用设置（回收站保留期等）
│  │  └─ syncStore.ts             编辑器/预览 DOM 句柄 + 同步开关
│  ├─ components/
│  │  ├─ tree/     TreePanel.tsx, TreeNode.tsx, RecentSection.tsx
│  │  ├─ editor/   EditorPane.tsx, CodeMirrorSetup.ts
│  │  ├─ preview/  PreviewPane.tsx, markdownIt.ts（双链插件 + 源码行号插件 + 自定义 fence）, frontMatter.ts, highlight.ts（代码高亮）
│  │  ├─ search/   SearchPanel.tsx, snippet.ts
│  │  ├─ star/     StarredPanel.tsx
│  │  ├─ backup/   BackupPanel.tsx
│  │  ├─ trash/    TrashPanel.tsx
│  │  ├─ welcome/  WelcomeScreen.tsx
│  │  └─ common/   Toolbar.tsx, StatusBar.tsx, ToastHost.tsx, ConfirmDialog.tsx,
│  │               ConflictDialog.tsx（外部修改冲突三选一）, CommandPalette.tsx（Ctrl+K）,
│  │               SettingsPanel.tsx, InlineInput.tsx（内联输入框）, vaultPicker.ts
│  ├─ hooks/
│  │  ├─ useAutoSave.ts            800ms 防抖自动保存
│  │  ├─ useTreeEvents.ts          订阅后端 tree-changed 事件
│  │  ├─ useScrollSync.ts          编辑器 ↔ 预览滚动同步（胶水层）
│  │  ├─ useExternalChangeWatch.ts 外部改动检测：静默重载 / 弹冲突
│  │  └─ useKeyboardShortcuts.ts   快捷键（含 Ctrl+K）
│  ├─ lib/
│  │  ├─ scrollSync.ts             滚动同步的纯算法（零 import，可直接测）
│  │  ├─ fuzzy.ts                  模糊匹配（命令面板用，零 import，可直接测）
│  │  ├─ commands.ts               命令注册表（每次打开面板现算）
│  │  └─ createTarget.ts           "新建物放在哪"的公共规则
│  └─ styles/                     global / tree / preview / code / command
├─ tests/
│  └─ frontend/                   前端单元测试（node --test，不进打包产物）
└─ src-tauri/
   ├─ Cargo.toml
   ├─ tauri.conf.json
   ├─ capabilities/default.json
   ├─ icons/                       应用图标
   └─ src/
      ├─ main.rs                   入口（桌面）
      ├─ lib.rs                    run()：插件注册、状态初始化、命令注册
      ├─ error.rs                  AppError（统一错误模型）
      ├─ state.rs                  AppState 与全局写锁
      ├─ settings.rs               应用设置（读写 settings.json）
      ├─ models/
      │  ├─ mod.rs                 NodeRow、NodeKind、内部模型
      │  └─ dto.rs                 前后端传输用的 DTO（camelCase）
      ├─ db/
      │  ├─ mod.rs
      │  ├─ pool.rs                连接初始化、PRAGMA
      │  ├─ schema.rs              建表 SQL（见 §4.1）
      │  └─ repo/
      │     └─ node_repo.rs        节点的增删改查（标签与 FTS 也在这里）
      ├─ fs/
      │  ├─ mod.rs
      │  ├─ vault.rs               库根管理、路径安全（防目录穿越）
      │  ├─ parser.rs              front-matter 解析/序列化（serde_norway）
      │  ├─ scanner.rs             全量扫描、UUID 回写、侧车文件
      │  ├─ watcher.rs             notify 监听 + 去抖
      │  └─ atomic.rs              原子写（Windows rename 覆盖问题）
      ├─ text.rs                   中文分词展开 + MATCH 串构造（见 §6.7）
      ├─ services/
      │  ├─ note_service.rs        笔记 CRUD、保存、重命名、回收站、书签、最近打开
      │  ├─ tree_service.rs        树查询
      │  ├─ search_service.rs      搜索、标签筛选
      │  ├─ wikilink_service.rs    双链解析（见 §6.6）
      │  └─ backup_service.rs      导入导出（MD / ZIP，见 §6.5）
      ├─ commands/
      │  ├─ mod.rs                 命令注册表（29 条）
      │  └─ node.rs  vault.rs  search.rs  wikilink.rs  backup.rs  settings.rs
      └─ events.rs                 AppEvent 定义与广播
```

**和最初规划的差异（为什么）**

| 原计划 | 实际做法 | 原因 |
| --- | --- | --- |
| `sync/coordinator.rs` 单独一个写入口模块 | 没有这个模块，"改文件 + 改索引"直接写在 service 里 | 整个应用只有一把全局写锁，再套一层 coordinator 是过度设计；service 层已经能直接被测试调用 |
| `tag_repo.rs` / `trash_repo.rs` 独立仓储 | 并入 `node_repo.rs` | 标签和回收站最终都只是 `nodes` 表上的列/条件，拆开反而让调用链变长 |
| `tag_service.rs` / `trash_service.rs` | 标签并入 `search_service`，回收站并入 `note_service` | 标签本质是"按条件筛选节点"，回收站本质是"笔记的另一种状态"，不需要独立 service |
| `tree.rs` / `tag.rs` / `trash.rs` 三个命令文件 | 合并为 `node.rs` + `search.rs` | 命令数少的时候，一个文件更利于对照阅读 |

### 7.1 为什么 service 与 repo 分两层

- **repo**：只关心"这一行数据怎么存取"，不关心业务规则；
- **service**：负责"这个操作涉及哪些文件改动 + 索引改动 + 事件广播"的编排，是业务规则的唯一所在地；
- **command**：只做参数校验和错误转换。

好处：service 可以被 command 和其它 service 复用（比如导入功能复用 note_service 的写文件逻辑），且单元测试可以直接测 service 而不用经过 Tauri。

---

## 8. IPC 契约（Tauri Commands）

前端**只能**通过这些命令访问后端，不得直接碰文件系统。

### 8.1 命令清单

> 下表与 `src-tauri/src/commands/mod.rs` 里注册的清单**逐条对应**（共 29 条）。
> 凡是"规划中但还没实现"的，都放在 §15 待决问题里，不混进契约表——
> 否则前端同学照着表写代码会以为接口已经存在。

| 命令 | 入参 | 返回 | 说明 |
| --- | --- | --- | --- |
| `open_vault` | `path: String` | `VaultInfo` | 打开/创建库并初始化索引 |
| `get_vault_info` | — | `VaultInfo` | 当前库信息（路径、节点数、索引时间） |
| `reindex_vault` | — | `ReindexReport` | 全量重建索引 |
| `get_tree` | `parent_uid: Option<String>` | `Vec<NodeDto>` | 取子节点（懒加载）；传 `None` 取根 |
| `create_note` | `parent_uid: Option<String>, title: String` | `NodeDto` | 新建笔记 |
| `create_folder` | `parent_uid: Option<String>, title: String` | `NodeDto` | 新建文件夹 |
| `read_note` | `uid: String` | `NoteContentDto` | 读正文 + front-matter |
| `save_note` | `uid: String, body: String, title: Option<String>, tags: Option<Vec<String>>` | `NodeDto` | 保存（原子写 + 索引）；`body` **只是正文**，`title` / `tags` 不传 = 不改这两项 |
| `rename_node` | `uid: String, title: String` | `NodeDto` | 重命名（文件重命名 + 标题更新） |
| `move_node` | `uid: String, new_parent_uid: Option<String>, index: Option<i64>` | `NodeDto` | 移动/排序；`new_parent_uid = None` 表示**移到库根** |
| `delete_to_trash` | `uid: String` | `()` | 移入回收站 |
| `restore_from_trash` | `uid: String` | `NodeDto` | 从回收站还原 |
| `empty_trash` | — | `i64` | 清空回收站（**物理删除**，需二次确认） |
| `list_trash` | — | `Vec<TrashItemDto>` | 回收站列表 |
| `search` | `query: String, limit: Option<i64>` | `Vec<SearchHitDto>` | 全文搜索（中文按双字短语匹配） |
| `nodes_by_tag` | `tag: String` | `Vec<NodeDto>` | 按标签筛选 |
| `list_tags` | — | `Vec<TagDto>` | 全部标签及计数 |
| `toggle_star` | `uid: String` | `NodeDto` | 切换书签（落盘到 front-matter / 侧车） |
| `list_starred` | — | `Vec<NodeDto>` | 书签列表 |
| `touch_recent` | `uid: String` | `()` | 记录一次"打开" |
| `list_recent` | `limit: Option<i64>` | `Vec<NodeDto>` | 最近打开（默认 20 条） |
| `resolve_wikilink` | `title: String` | `WikilinkTarget` | 双链解析；`uid = null` 表示目标不存在 |
| `list_note_titles` | — | `Vec<(String, String)>` | 全部笔记的 `(uid, title)`，供双链补全 |
| `export_nodes` | `uids: Vec<String>, format: ExportFormat, dest_path: String` | `String` | 导出，返回产物路径 |
| `import_files` | `paths: Vec<String>, target_uid: Option<String>` | `ImportReport` | 导入；`target_uid = None` 表示导入到库根 |
| `save_note_as` | `uid: String, content: String, dest_path: String` | `String` | 把指定内容另存为一个**新文件**，返回写出的路径 |
| `get_settings` | — | `SettingsDto` | 读取应用设置（回收站保留期、是否回写 ID） |
| `set_settings` | `trash_retention_days: Option<u32>, write_back_ids: Option<bool>` | `SettingsDto` | 修改设置并**立即落盘**；参数是 `Option`，不传 = 不改这一项 |
| `purge_expired_trash` | — | `i64` | 立刻清理超过保留期的回收站条目，返回清理条数 |
| `save_asset` | `uid: String, file_name: String, data_base64: String` | `AssetDto` | 把一张图片存进笔记旁边的 `assets/` 目录；返回落盘后的相对路径 |

**五个容易踩的参数语义**

1. `move_node` 的 `new_parent_uid = None` 是"**移到库根**"，不是"保持原父目录"。
   同级重排时前端必须显式把当前父目录的 uid 传进来，否则会意外把节点甩到根层级。
2. `export_nodes` 的 `dest_path` 由前端先弹"另存为"对话框拿到，
   后端不弹窗（保持后端无状态、可被测试直接调用）。
3. `resolve_wikilink` 返回的 `WikilinkTarget` 里同时有 `exists` 和 `ambiguous`：
   `ambiguous = true` 表示库里有多个同名笔记，链接会指向**最近更新的那个**，
   前端应当提示用户存在歧义。
4. `save_note_as` 的 `content` 由前端传（不是后端去读文件）：
   冲突对话框里"我的版本"是**编辑器里的当前内容**，
   用检测冲突那一刻的快照会丢掉用户之后又打的字。
   `dest_path` 同样是前端弹原生对话框拿到的。
5. `set_settings` 的两个参数都是 `Option`：
   这样"只改回收站保留期"不会把"是否回写 ID"意外清成默认值。
   后端**先写磁盘、写成功了再改内存**，
   写失败时内存里的值保持原样，界面显示的设置和磁盘上的设置始终一致。

**`save_note` 的参数语义（v0.4.0 改过，最容易踩的一个）**

| 参数 | 类型 | 含义 |
| --- | --- | --- |
| `uid` | `String` | 目标笔记 |
| `body` | `String` | **正文**，不含 front-matter |
| `title` | `Option<String>` | `None` = 不动 front-matter 里的 `title`；`Some(x)` = 覆盖 |
| `tags` | `Option<Vec<String>>` | `None` = 不动 front-matter 里的 `tags`；`Some(v)` = **整体替换**（不是追加） |

1. `body` 里**不要**塞 front-matter。正文第一行如果是 `---`，会被当成普通正文看待，
   所以后端不会去解析它——这也是为什么解析正文的 `parseFrontMatter` 必须在**前端读入时**做一次，
   而不是每次保存时做。
2. `tags` 是**整体替换**语义，不是"追加一个标签"。
   想追加，前端得先读出旧标签再拼上新的。
3. 前端必须**显式传 `null`**（`saveNote(uid, body, title ?? null, tags ?? null)`），
   传 `undefined` 会被 Tauri 的参数绑定当成"这个参数没传"，行为一样但容易和别人混淆。
4. 后端**只改正文**、front-matter 从磁盘上的原文件取回再合并。
   所以"用户改了 front-matter 里的某个字段"这件事，v0.4.0 之后要通过
   `title` / `tags` 这两个参数或者直接改文件来实现——
   前端不再有"把 front-matter 一起提交"的通道。

**`save_asset` 的参数语义**

| 参数 | 类型 | 含义 |
| --- | --- | --- |
| `uid` | `String` | 目标笔记。图片会放在**它所在目录**下 |
| `file_name` | `String` | 用户给的文件名；后端会**清洗**（去目录成分、替换非法字符）、**校验扩展名**、**去重** |
| `data_base64` | `String` | 图片内容的 base64 编码 |

1. `data_base64` 用 base64 是因为 Tauri 的命令参数走 JSON，JSON 只能装文本。
   代价是体积涨约 1/3，对本地 IPC 可以接受。
2. **返回的 `rel_path` 是"相对这篇笔记所在目录"的**（`assets/图 1.png`），
   前端拿它直接拼 `![](...)` 就行，不用关心笔记在库里的哪一层。
3. 后端**不建索引**：图片不是节点，扫描器也不扫 `assets/`。
   素材不进索引，也就不参与搜索、不出现在目录树里。

### 8.2 DTO 示例

```rust
// src-tauri/src/models/dto.rs
/// 树节点。前端所有节点操作都用 uid 寻址（D2），rel_path 仅用于展示。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NodeDto {
    pub uid: String,              // UUID v7
    pub parent_uid: Option<String>,
    pub kind: u8,                 // 0=文件夹 1=笔记
    pub title: String,
    pub slug: String,
    pub rel_path: String,         // 相对 Vault 根，正斜杠分隔
    pub tags: Vec<String>,
    pub is_starred: bool,
    pub trashed_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
    pub child_count: u32,         // 前端渲染展开箭头用
    pub body_len: u32,
}
```

### 8.3 错误模型

```rust
// src-tauri/src/error.rs
#[derive(Debug, thiserror::Error, Serialize)]
#[serde(tag = "kind", content = "detail", rename_all = "camelCase")]
pub enum AppError {
    #[error("节点不存在: {uid}")]
    NotFound { uid: String },
    #[error("文件已被外部修改")]
    Conflict { detail: String },
    #[error("文件名非法: {path}")]
    InvalidPath { path: String },
    #[error("同名节点已存在: {name}")]
    Duplicate { name: String },
    #[error("不能把节点移动到它自己的子节点下")]
    CycleDetected,
    #[error("IO 失败: {path} —— {detail}")]
    Io { path: String, detail: String },
    #[error("解析失败: {detail}")]
    Parse { detail: String },
    #[error("数据库错误: {detail}")]
    Db { detail: String },
}
```

前端统一处理：`kind` 已知 → 弹出对应提示；`kind` 未知 → 通用错误 + 复制详情。

### 8.4 后端 → 前端事件

| 事件 | 载荷 | 前端反应 |
| --- | --- | --- |
| `tree-changed` | `{ changedUids: Vec<String> }` | 重新拉取受影响的树分支 |
| `note-changed-external` | `{ uid, content }` | 若正打开该笔记 → 提示冲突 |
| `index-progress` | `{ phase, done, total }` | 重建索引时显示进度条 |
| `vault-changed` | — | 库根变了 → 全量刷新 UI |

---

## 9. 前端设计

### 9.1 布局

```
┌───────────────────────────────────────────────────────────────────────────┐
│ 标题栏: [库名 ▾] [🔍 搜索]  [标签▾] [★书签] [🗑回收站]      [编辑|分屏|预览] │
├──────────────┬────────────────────────────────────────────────────────────┤
│  目录树      │  面包屑: 工作 / 前端 / Tauri 笔记        [保存状态: 已保存]   │
│              ├───────────────────────────┬────────────────────────────────┤
│ ▾ 工作       │                           │                                │
│   ▾ 前端     │      CodeMirror 6         │       markdown-it 预览          │
│     • Tauri  │      源码编辑器           │       (支持双链/高亮/任务列表)   │
│   • Rust     │                           │                                │
│ ▸ 读书笔记   │                           │                                │
├──────────────┴───────────────────────────┴────────────────────────────────┤
│ 状态栏: 1,234 字 · 中文 · UTF-8 · 已索引 10,432 个节点 · 上次保存 21:41:02 │
└───────────────────────────────────────────────────────────────────────────┘
```

### 9.2 状态管理（Zustand）

```ts
// src/store/treeStore.ts —— 树的唯一真相来源在**后端**，前端只缓存
interface TreeState {
  nodes: Record<string, NodeDto>;   // uid -> 节点
  rootUids: string[];
  expanded: Set<string>;
  selectedUid: string | null;
}
// 任何写操作都走"调后端 → 成功后按 tree-changed 事件更新本地缓存"，
// 前端**不乐观更新**节点树（树的拓扑变更涉及防环、路径重算等复杂规则，
// 乐观更新容易与服务端规则不一致）
```

**原则**：前端不做乐观更新（除了纯 UI 状态如展开/选中）。树的移动/重命名等操作要等服务端确认后再刷新，避免"看起来移动成功了但实际失败"的错位。

### 9.3 编辑器与滚动同步

**编辑器**：CodeMirror 6
- `@codemirror/lang-markdown`（语法高亮）
- `@codemirror/search`（内置搜索 + 高亮装饰，用于"跳转命中处"）
- `@codemirror/state` + `@codemirror/view`（自定义滚动同步）

#### 编辑器里只有正文（v0.4.0 起）

```
┌─────────────────────────────────────────────┐
│ 属性行:  [📄 标题          ] [🏷 标签, 标签 ] │  ← NoteMetaBar
├─────────────────────────────────────────────┤
│ # 正文第一行                                 │
│                                             │
│ 正文第二行（CodeMirror 6）                   │
└─────────────────────────────────────────────┘
```

- **编辑器里看不到 front-matter**。`editorStore.content` 存的**只有正文**，
  打开笔记时用 `parseFrontMatter(note.content)` 剥一次，
  剥出来的 front-matter **原文**另存到 `editorStore.frontMatter`（给「另存为」用）。
- **属性行**（`src/components/editor/NoteMetaBar.tsx`）承接标题和标签的编辑：
  标题一个输入框，标签一个逗号分隔的输入框，失焦或回车提交。
  提交 = 调一次 `save_note(uid, body, title, tags)`。
- 前端的 `savedContent` 也**只存正文**。
  这是"光标不跳页首"的关键：外部改动检测比的是正文，
  自动保存只改 front-matter 的 `updated:` → **正文没变** → 不会误判成外部改动 → 不会静默重载。

**为什么属性行的草稿只在 `uid` 变化时重置**
`useEffect(() => {...}, [uid])`——如果把 `title` / `tags` 也放进依赖，
保存后 store 会用后端返回的值回写，把用户正在输入的草稿冲掉（用户刚打的字就没了）。

**一个曾经踩过的坑**
属性行提交时传的是 **草稿解析出来的 `newTags`**，不是 store 里的旧 `tags`。
传旧值的话，"只改标签不改标题"会被静默丢弃（判定条件发现标签变了 → 进了提交分支 → 却把旧标签发了回去）。

#### 渲染管线（前端）

```
content（正文）
  └─→ markdown-it().render(body)
        ├─ markdown-it-anchor        标题锚点（滚动定位）
        ├─ markdown-it-task-lists   任务列表
        ├─ 自定义 wikilink 插件      [[双链]] → 可点击
        ├─ 自定义 source_line 插件   顶层块加 data-src-line="起始行"
        ├─ 自定义 katex 插件（本文）  $...$ / $$...$$ → 公式
        ├─ 自定义 image 规则（本文）  相对路径 → nhasset:// 协议 URL
        └─ 自定义 fence 规则（本文）  ```mermaid → 占位块（异步渲染成 SVG）
```

> 注意：**预览侧不再二次剥 front-matter**。`content` 进来就已经是正文了，
> 再剥一次会把"正文第一行是 `---`"的笔记吃掉开头（后端有对应的集成测试守着这条）。

#### 三种新内容类型（v0.5.0 新增）

**1. 公式（KaTeX）**

- 行内 `$...$`、块级 `$$...$$`；
- 自己写 markdown-it 插件（块级规则 + 内联规则各一个），不用现成的插件——
  现成插件大多不支持"块级公式带 `data-src-line`"，而滚动同步全靠它；
- `$` 的三条防误伤规则：开头 `$` 后不能是空格、不能是数字（`$100` 是价钱）、结尾 `$` 前不能是空格；
- 安全性：KaTeX 默认 `trust: false`，`\href`、`\includegraphics` 这类能引入外部资源的命令**被禁用**；
  `throwOnError: false` 让写错的公式显示成红色源码，而不是让整个预览区崩掉。

**2. 图片**

- 自己写 image 渲染规则：相对路径 → 解析成库内相对路径 → 拼成 `nhasset://` 协议 URL；
- 越界路径（`../` 跳出库外）**拒绝并给出可见提示**，而不是留一个碎图图标；
- **先解码再解析**：markdown-it 的 image 规则在分词时会对 src 调一次 `normalizeLink`
  （把中文和空格变成 `%E7%A4%BA…`）。我们再编码一次就会变成 `%25E7…`（双重编码），文件根本找不到。
  所以流程必须是 **解码 → 解析路径 → 编码一次**。
- 顺带堵掉一个坑：编码过的 `javascript%3Aalert(1)` 长得不像危险协议，markdown-it 会放它过关；
  我们解码之后**必须重新校验一次协议**，否则就把真正的 `javascript:` 放进 `src` 了。

**3. Mermaid 流程图**

- markdown-it 的渲染是**同步**的，mermaid 的渲染是**异步**的（要动态加载图表类型、要量文字算布局），
  所以分成两步：
  1. **同步**：fence 规则遇到 `mermaid` 就输出一个占位 `<div>`，源码放在 `data-mermaid` 属性里；
  2. **异步**：HTML 挂到页面之后（`useEffect`），再去找这些占位块，一个一个渲染成 SVG。
- mermaid 整体是**动态 import** 的：它加上所有图表类型有好几 MB，
  静态 import 的话即使用户的笔记里一张图都没有，启动时也要全解析一遍；
- 渲染结果按源码做缓存，同一张图不重复渲染；
- 安全性：`securityLevel: 'strict'`（默认）+ v13 起 mermaid 不再支持 `htmlLabels`
  （标签一律用 SVG 文字渲染，从根上杜绝"图表里塞个 `<script>`"）。

#### 滚动同步算法（已实现，双向）

核心思路是让两边用**源码行号**当"公共语言"。markdown-it 的 `token.map` 记录了每个块对应的源码行区间，
`sourceLinePlugin` 把它写进 HTML 的 `data-src-line` 属性。

> **前提**：两边的行号必须指向**同一份文本**。
> v0.4.0 之前，编辑器显示的是全文（含 front-matter），预览渲染的却是正文，
> 于是编辑器第 1 行是 `---`、预览的 `data-src-line=1` 却是 `# 标题`——
> 整篇都错位了 front-matter 那么多行，滚动同步本来就对不准。
> 现在编辑器也只显示正文，两边行号天然对齐（实测行号差为 0）。

- **编辑器 → 预览**：读编辑器**当前可见的第一行**的行号 → 在预览的 `[data-src-line]` 块里
  **二分查找**"起始行 ≤ 该行"的最后一个块（块按文档顺序排列、行号递增，满足二分前提）→ `scrollTo` 对齐到顶部。
- **预览 → 编辑器**：线性扫描找到**第一个底边还在视口内**的块 → 读它的 `data-src-line` →
  `EditorView.scrollIntoView`（**只滚动、不动光标**，免得打断打字）。

**取"编辑器当前可见的第一行"——一个容易踩的坑**

这里**不能**用 `view.viewportLineBlocks[0]`。它描述的是"**已经渲染出来**的行块"，
不是"**看得到**的行块"。文档比较短时 CodeMirror 会把整篇都渲染出来，
于是 `viewportLineBlocks[0]` **永远是第 1 行**——哪怕用户早就滚到了中间。

后果是双向都废掉：
- 编辑器 → 预览：永远拿第 1 行去对齐，预览被一次次拽回顶部；
- 预览 → 编辑器：判断"编辑器已经停在这一行了"恒成立，于是什么都不做。

正确做法是 `view.lineBlockAtHeight(view.scrollDOM.scrollTop)`：
`scrollTop` 正好是"文档顶端到视口顶端"的高度，
`lineBlockAtHeight` 按**文档坐标**的高度找行块，拿到的就是视口顶部那一行。
（实测：滚到一半时它给出的行号与"DOM 里第一个还在可视区里的 `.cm-line`"完全一致。）

**防回弹**（这是双向同步最容易翻车的地方）：两边互相触发会形成
"编辑器滚 → 预览滚 → 编辑器又滚"的无限循环。对策有三层：

1. 每个方向 **100ms 防抖**：滚动停下来才真正同步；
2. 程序化滚动时给**对侧**加 **250ms 锁**，锁窗内对面的 scroll 事件一律忽略；
3. 位移小于 **2px** 直接不动，减少无谓抖动。

**生效条件**：只在**分屏模式**下生效（单栏模式没有"两边"可同步），且顶栏有开关可以随时关掉。

**已知取舍**：
- 是**块级对齐**而不是逐行精确——一个很长的段落内部不会逐行跟随；
- 预览侧找"视口顶部块"是线性扫描（每篇文档几百个块，实测无压力，超长文档未做虚拟化）；
- 没有做"按比例同步"的降级路径——`token.map` 为 null 的块（html_block 等）直接跳过，
  极端情况下两端行号会错位，但不会崩。

### 9.4 命令面板（Ctrl+K）

**为什么要有它**
原来这些能力散落在顶栏工具栏、左栏分区和各个浮层里：
"新建笔记"在左栏、"切换视图"在顶栏、"重建索引"在顶栏最右边……
鼠标要跑好几个地方，键盘用户更是完全没法用。
命令面板把它们收拢到一个输入框里：**打几个字 → 模糊匹配 → 回车执行**。

**结构**（`src/components/common/CommandPalette.tsx`）

```
命令注册表（lib/commands.ts）──┐
                               ├─→ 面板：输入框 + 候选列表 + 底部快捷键提示
全量笔记标题（后端）───────────┘
```

- **命令注册表是函数不是常量**（`buildCommands()`）：命令的**可用性**取决于当前状态
  （"收藏当前笔记"要求已经打开了一篇笔记），行为也取决于当前选中项
  （"新建笔记"要建到哪里）。写成常量数组的话，这些信息在模块加载时就固化了。
  所以**每次打开面板现算一遍**。
- **搜索笔记用 `list_note_titles()`**：树的缓存是懒加载的（只有展开过的节点），
  而标题表是全量的——和双链用的是同一份数据源。
- **两种模式**：浏览模式（找命令 / 找笔记）和标题模式
  （选了「新建笔记」之后输入的是"新笔记叫什么"）。
  切过去时清空原查询词，避免用户以为搜索没反应。

**模糊搜索**（`src/lib/fuzzy.ts`）
子序列匹配：用户想找「Tauri 架构」，可能只敲 "taur"、"t 架"、甚至 "ta架构"——
只要候选串里能**按顺序**挑出这些字符就算命中。
打分规则：连续命中加分更多、词首命中加分、开头命中加分最多、候选串越短越靠前。
这个算法是**纯函数、零依赖**，可以直接在 Node 里跑单元测试。

**为什么自己写而不用现成的库**
现成的命令面板库（cmdk 之类）要额外装一个依赖，
而且它们大多假设"列表是外部传进来的"，而这里的候选要每次打开时现算。

### 9.5 代码高亮

**选型：highlight.js 而不是 Shiki**（§15 的 Q6）
- Shiki：语法最准（和 VS Code 同一套 TextMate 语法），但是 **WASM**，
  要异步加载、体积大（几百 KB 起），离线场景还得自己缓存 wasm；
- highlight.js：纯 JS，**同步**调用，只注册常用语言的话打包体积只涨几十 KB。

本地优先的应用要照顾"没有网络"和"打开要快"这两件事，所以选 highlight.js。

**语言包是动态加载的**（`import('highlight.js/lib/languages/rust')`）：
全量有 190+ 种语言，全部打进首屏太大。所以：
- 启动时 `preloadLanguages()` 把常用语言加载好（不 await，失败不挡启动）；
- 渲染时 `normalizeLanguage(info)` 问一次"这个语言准备好了吗"——
  **在渲染时判断而不是创建渲染器时判断**，
  否则语言加载完了代码块还是不高亮（要等下一次重渲染才变）。

**自定义 fence 渲染规则：为什么不能直接用 markdown-it 的 `highlight` 选项**
markdown-it 的 fence 规则里有这么一段：
```js
if (highlighted.indexOf('<pre') === 0) { return highlighted + '\n'; }
```
只要 `highlight` 回调返回的字符串**以 `<pre` 开头**，markdown-it 就把它**原样吐出去**，
**不会**再往 `<pre>` 上加 token 的属性。而 `data-src-line` 正是加在 token 上的——
这么写的话，代码块就**悄悄丢掉**了源码行号，滚动同步遇到代码块时会定位错，
而且**不会报任何错**。所以自己写 fence 规则，手动把 `token.attrs` 拼回去。

**主题**（`src/styles/code.css`）
highlight.js 自带的主题是写死的颜色，不跟着应用的浅色 / 深色走。
本应用的配色由 `global.css` 的 CSS 变量定义，深色模式是
`@media (prefers-color-scheme: dark)` 触发的。所以自己写一份主题：
颜色全部走 CSS 变量，浅色深色各定义一套，代码块于是跟着系统主题一起变。

### 9.6 双链的前端实现

**标题映射缓存**：双链渲染时要判断"目标存不存在"。如果每渲染一个双链就调一次
`resolve_wikilink`，一篇有 20 个双链的笔记就会发 20 次请求。所以：

- 前端用 `list_note_titles()` 拉一次**全量标题表**缓存成 `小写标题 → uid 列表`；
  （这里不能用树缓存——树是懒加载的，只含"已展开过"的节点，标题表才是完整的）
- 渲染时只查内存，**零请求**；同名多个时列表长度 > 1 即判定为歧义；
- 刷新时机：打开笔记库时 + 每次 `tree-changed` 事件（新建/改名都会让标题表过期）。

**点击时才问后端**：渲染用的映射表可能落后于后端，而且后端 `resolve` 还有
"标题匹配不上就按 slug（文件名）匹配"的兜底。所以**点击时**才调 `resolve_wikilink(title)`
拿权威结果。渲染快、点击准，两头都不浪费请求。

**点击的三种结果**：

| 后端返回 | 前端行为 |
| --- | --- |
| `exists = true, ambiguous = false` | 直接打开该笔记 |
| `exists = true, ambiguous = true` | 打开（指向最近更新的那个），并弹一条"存在多个同名笔记"的提示 |
| `exists = false` | 弹一条**带「创建」按钮**的提示条；确认后调 `create_note`（放在当前笔记所在文件夹，没打开笔记就放库根）并打开 |

---

## 10. 性能预算与容量假设

| 指标 | 目标 | 前提 |
| --- | --- | --- |
| 冷启动 → 树可交互 | < 1.5 s | 1 万节点，本地 SSD |
| 全量扫描 | < 3 s | 1 万节点 |
| 搜索响应 p95 | < 50 ms | 1 万节点 |
| 保存笔记到落盘 | < 100 ms | 单文件 |
| 预览渲染 | < 100 ms | 1 万字文档 |
| 内存占用 | < 300 MB | 1 万节点全量载入 |
| 单笔记体积 | < 2 MB | 超过则提示拆分 |

**规模假设**：树深度 < 10；节点总数 < 50,000（超出则树改为懒加载 + 虚拟滚动）。

---

## 11. 测试策略

| 层级 | 工具 | 覆盖内容 | 现状 |
| --- | --- | --- | --- |
| Rust 单元测试 | `cargo test` | front-matter 解析/序列化往返、未知字段保留、**坏 YAML 原文照抄**、文件名清洗、**FTS MATCH 串转义**、**CJK 分词展开**、路径安全（防 `../` 穿越）、**设置文件的读写与容错**、**`.gitignore` 块的幂等与不覆盖**、**素材文件名清洗 / 同名去重 / 扩展名白名单**、**`nhasset://` 的百分号解码与越界拦截** | ✅ 59 个 |
| Rust 集成测试 | `cargo test` + `tempfile` | 虚拟 Vault：扫描建索引 → CRUD → 搜索 → 回收站还原 → 重建索引后数据一致 | ✅ 7 个（主线） |
| Rust 集成测试（外围能力） | 同上 | 双链 / 导入导出 / 书签 / 最近打开 / **设置与回收站保留期** / **索引库位置与 `.gitignore` 自动维护** / **只改正文时 front-matter 的保留与重建规则**，见 `tests/advanced_features.rs` | ✅ 44 个 |
| 前端单元测试 | `node --test` + Node 类型剥离 | markdown-it 双链插件渲染、`data-src-line` 源码行号、滚动同步的二分查找与视口定位、**代码高亮**、**模糊搜索**、**新建目标规则**、**front-matter 的剥离与拼接**、**图片路径解析（双重编码 / 盘符 / 越界）**、**公式的 `$` 防误伤规则**、**Mermaid 占位块**，见 `tests/frontend/` | ✅ 65 个 |
| React 组件测试 | jsdom + Testing Library | 面板交互、双链点击、Toast 行为 | ❌ 未搭建（先不装 jsdom 这一个依赖） |
| **端到端（真实界面）** | **WebView2 的 CDP 调试端口** | 连进应用自己的 WebView：读真实 DOM、点真实按钮、截真实画面。双链 / 书签 / 导入导出 / 滚动同步 / 状态栏计数 / 命令行启动 / 外部修改冲突 / 大文档性能 / **代码高亮 / 命令面板 / 设置面板** / **编辑器只显示正文 / 属性行改标题标签 / 光标不跳页首** / **图片显示与粘贴插入 / 公式 / 流程图** | ✅ 见 [附录 E](#附录-e--界面验收cdp)，35 份脚本 + 4 份场景编排 |
| **端到端（原生对话框）** | **Win32 消息** | Windows 原生「另存为 / 打开」框：叫出对话框 → 写路径 → 点确认 → 验产物落盘 | ✅ 见附录 E.4，`run-native-dialog-scenario.ps1` |
| 端到端（WebdriverIO） | `tauri-driver` + WebdriverIO | 自动化跑 §14 的 40 步清单 | ❌ 尚未搭建（上面那条已经能覆盖大部分交互，暂不引新依赖） |
| **一致性验收** | 手测脚本 | 见 §14 自测清单 | ✅ 清单已就绪（40 步，已在真机上验过） |

**前端测试为什么不用 jsdom**：要测的都是"纯函数 + 字符串"——markdown-it 渲染、
双链标题表查询、滚动同步的行号查找——不需要真 DOM。所以把滚动同步的算法抽到了
`src/lib/scrollSync.ts`（**零 import 的叶子模块**），任何环境都能直接 import 它跑测试。
代价是 React 组件的交互暂时没有自动化覆盖，这部分靠 §14 的人工清单兜底。

**必测的边界场景**（打 ✅ 的已有自动化测试覆盖）：
1. ✅ 同名同级（应自动加后缀，不覆盖）
2. ✅ 移动到自己的子目录下（应拒绝）
3. ✅ 文件名含 Windows 非法字符（应清洗）
4. ✅ front-matter 含未知字段（应原样保留）
5. ✅ 外部编辑器改文件（应提示冲突，不静默覆盖）——冲突对话框已做（重新载入 / 保留我的 / 另存为），真机验过
6. ✅ 删掉整个索引 DB（应能从 Vault 完整重建，包括回写 UUID）
7. ✅ 一万字文档的滚动同步不卡顿——用 20,685 字的长笔记实测（201 个预览块）：
   打开该笔记 133ms；一次同步的端到端延迟 110–118ms（含 100ms 防抖，**实际计算 10–18ms**）；
   连续滚 61 步共 1215ms，**长任务（>50ms）0 个**，期间渲染 74 帧 / 理论满帧 73 帧（不丢帧）。
8. ✅ 导入的同名文件不覆盖原件（大小写不同也算同名）
9. ✅ 恶意 ZIP 的路径穿越被 `enclosed_name()` 挡住
10. ✅ 书签落盘，重建索引后不丢（INV-1）
11. ✅ 导入/导出的**原生文件对话框**真跑通：点「导出」真的弹出 Windows「另存为」，
    填路径点「保存」后 ZIP 落盘且子目录结构保留（`甲/`、`乙/` 都在）；
    点「导入」弹出「打开」框，选文件后提示"导入 1 个文件"，树里和磁盘上都多出那篇笔记。
    （做法见附录 E.4——UIA 走不通，最后是用 Win32 消息打通的。）
12. ✅ 代码高亮：带语言的代码块出现 `hljs-keyword` / `hljs-string` / `hljs-title` 等 token；
    没标语言的退化成纯文本（不乱标）；**代码块仍然带 `data-src-line`**（滚动同步靠它）。
13. ✅ 命令面板：Ctrl+K 打开 → 列出命令（15 条固定命令 + 每个标签一条筛选命令，
    测试夹具里共 17 条）→ 输入关键词能收窄 → 回车真的执行了
    （验的是「切换到预览模式」，执行后主区变成 `.panes--preview`）。
14. ✅ 设置面板：能打开 → 保留期预设正确高亮 → 点「90 天」后 `settings.json` 里真的变成 90。
15. ✅ 索引库和日志搬进笔记库：`<库根>/.notehub/index.db` + `notehub.log` 同时出现；
    库根自动多出一份 `.gitignore`（索引/日志/回收站被排除，`meta.json` **没有**被排除，
    用户原有的规则也没被覆盖）；**旧版本留在 `%APPDATA%` 的索引被自动搬过来**；
    外部新建一个 `.md` → 日志里出现**一次**「检测到外部改动，已同步 1 个节点」，
    进程 CPU 占用正常（不是监听器死循环）。
16. ✅ 编辑体验（v0.4.0）：编辑器里**看不到 front-matter**（正文第一行就是 `# 标题`）；
    属性行显示标题与标签，改完**树上的标题与标签跟着更新**，
    磁盘文件的 front-matter 里 `custom_field` / `nested` / `aliases` **一个没少**、顺序不变；
    **在正文中间打字 → 等自动保存（800ms 防抖 + 写盘）→ 光标仍在原位**（不是回到页首），
    文档也没有被静默重新载入；
    预览与编辑器的行号**对齐**（编辑器第 1 行 = 预览 `data-src-line=1`，行号差 0）。
17. ✅ 内容能力（v0.5.0）：
    - **图片**：相对路径 `![](assets/x.png)` **真的加载出来**（`naturalWidth = 240`，不是碎图）；
      越界路径（`../../越界.png`）给出**可见提示**而不是静默失败；
      粘贴一张图 → 文件真的落到 `<笔记目录>/assets/`，正文里多出 `![](assets/粘贴测试.png)`，
      预览能显示，自动保存完成。
    - **公式**：3 个 `.katex` 节点（2 行内 + 1 块级），**块级公式带 `data-src-line`**，
      价钱 `$100` **没有被误判**成公式。
    - **流程图**：`mermaid` 代码块渲染成 **SVG**，且仍带 `data-src-line`。
    - 回归：代码高亮没被改坏；**滚动同步仍然双向正常**（编辑器带动预览 424，预览带动编辑器 6）。

---

## 12. 里程碑与验收标准

| 里程碑 | 内容 | 验收标准 |
| --- | --- | --- |
| **M0 地基** | Tauri 骨架、库打开/创建、SQLite schema、扫描器、只读树 | 能打开一个含 100 个 md 的目录并正确显示树；`cargo test` 通过 |
| **M1 编辑** | CodeMirror 分屏 + 预览、实时保存、front-matter 解析、新建/重命名/删除 | 新建并保存一篇笔记，重启应用后内容与标题、标签都在 |
| **M2 索引** | FTS5 + CJK 分词、搜索面板、命中高亮跳转、标签筛选 | 搜中文子串能命中（如"笔记"命中"笔记软件"）；搜英文能前缀匹配 |
| **M3 树增强** | 拖拽移动/排序、防环校验、UUID 回写、书签、最近打开、双链解析 | 重命名文件夹后，已收藏的笔记、书签、双链全部仍然有效 |
| **M4 回收站与导入导出** | 回收站、还原、清空、ZIP 导出/导入、id 冲突处理 | 删除→还原，文件回到原路径；导出 ZIP 再导入，笔记都在 |
| **M5 打磨与发布** | 主题、设置面板、快捷键、打包（msi/nsis）、性能优化 | 1 万节点库冷启动 < 1.5s；Windows 打包产物可安装运行 |
| **M6 编辑体验** | 元数据隐藏 + 属性行 + 光标不跳页首 + 滚动同步修正 | 编辑器里没有 front-matter；自定义字段保存后原样保留；自动保存后光标不动 |
| **M7 内容能力** | 库内图片（显示 + 粘贴/拖拽插入）+ KaTeX 公式 + Mermaid 流程图 + `nhasset://` 协议 | 图片真能加载；粘贴后文件落盘且正文自动写入引用；公式与流程图渲染出来且保住 `data-src-line`；库外路径被拒绝 |

---

## 13. 风险登记表

| # | 风险 | 影响 | 对策 |
| --- | --- | --- | --- |
| R1 | **中文分词失效**：忘记 CJK 展开，FTS5 对中文基本不可用 | 搜索功能形同虚设 | §4.1 + §6.7 的展开逻辑必须有单元测试；启动时自检 `SELECT sqlite_compileoption_used('ENABLE_FTS5')` |
| R2 | **Windows 文件覆盖**：直接 rename 到已存在文件失败 | 保存报错 | §6.1 原子写封装；二期换 `MoveFileExW` |
| R3 | **事件风暴**：自写触发监听，循环放大 | 卡顿、索引错乱 | §5.3 三重保险（哈希幂等 + 自写登记簿 + 写锁串行） |
| R4 | **外部修改覆盖未保存编辑** | **丢用户数据** | §5.4 冲突提示，绝不静默覆盖 |
| R5 | **索引与文件不一致**（中途崩溃） | 树里出现幽灵节点 | 启动时全量扫描自愈；SQLite 是派生数据，重建即可恢复 |
| R6 | **front-matter 覆盖用户字段** | 用户自定义数据丢失 | 解析用保序 Mapping，写回保留未知字段；写测试 |
| R7 | **大库性能**：万级节点全量传输 | 首屏慢 | §10 预算；节点数超阈值改懒加载 + 虚拟滚动 |
| R8 | **Git 冲突**：多设备同时改同一 md | 用户手动解决（可接受） | 不做自动合并；但要保证**不写坏文件**（原子写） |
| R9 | **Tauri 版本**：`tauri` 2.13.1 要求 rust-version 1.92，但最新传递依赖要求更高 | 编译失败 | 本机已升级到 **Rust 1.100.1**；`rust-toolchain.toml` 钉 `stable` 而非精确补丁号（精确版本会让 rustup 去镜像下载独立工具链，国内源常 404） |
| R10 | **双链歧义**：同名笔记多份 | 链接指向不确定 | 解析返回候选列表，UI 提示并让用户选 |

---

## 14. 自测清单（人工验收脚本）

按顺序执行，任何一步失败即为缺陷。

**打 ✅ 的是已经在真机上验过的**（用 WebView2 的 CDP 调试端口驱动真实界面，
见 [附录 E](#附录-e--界面验收cdp)）；打 ⬜ 的还需要你在自己的真实库上走一遍。
（当前清单已全部打 ✅，这一句留着是为了以后加新步骤时有个规矩可循。）

1. ✅ 建一个空目录作为 Vault，用应用打开 → 树为空，无报错。
2. ✅ 建 3 层文件夹 `a/b/c`，在 `c` 下新建 `测试.md` → 树正确显示 4 层。
3. ✅ 在 `测试.md` 写中文正文，Ctrl+S → 状态栏显示"已保存"，用记事本打开该文件 → 内容一致，且文件头有 `id:` 和 `title:`。
4. ✅ 搜索框输入"测试" → 命中该笔记；点击结果 → 打开该笔记且"测试"被高亮。
5. ✅ 搜索框输入"zzzz不存在" → 0 结果，无报错。
6. ✅ 重命名文件夹 `a` → `A` → 树更新；刷新应用重启 → 层级和笔记都还在，笔记的 id 没变。
7. ✅ 拖动 `c` 到根目录 → 树更新；重启 → 位置正确。
8. ✅ 尝试把 `a` 拖进 `a/b/c` 内 → 应被拒绝并给出提示（防环）。
9. ✅ 删除 `A`（含子文件）→ 进回收站；树里消失；回收站面板能看到并显示原路径。
10. ✅ 从回收站还原 → 文件回到原路径，内容完整。
11. ✅ 给笔记加标签 `rust`，按该标签筛选 → 只显示这篇。
12. ✅ 全文搜索 `笔记软件` → 命中含"笔记软件"的文件（验证 CJK 分词）。
13. ✅ 全选导出 ZIP → 解压检查目录结构与内容；再导入回另一个 Vault → 笔记都在。
14. ✅ 关闭应用 → 删掉 `<库根>/.notehub/index.db` → 重开应用 → 树自动重建，UUID 被回写进 md 文件。
    （0.2.x 时代的索引在 `%APPDATA%\com.notehub.desktop\notehub-*.db`；0.3.0 起升级时会自动搬过来。）
15. ✅ 用 VSCode 改一篇已打开的笔记并保存 → 应用提示"文件已被外部修改"，不静默覆盖。
    （已真机验过：编辑器里有未保存改动 + 磁盘被外部改 → 弹出「重新载入 / 保留我的 / 另存为」三选一对话框；
    点「重新载入」后编辑器真的换成磁盘内容、用户打的字消失；点「保留我的」后磁盘被我的版本覆盖、外部那行消失。）
16. ✅ 在笔记里写 `[[另一篇笔记的标题]]` → 预览里渲染成可点击链接；点击 → 跳到那篇笔记。
17. ✅ 写一个库里**不存在**的标题 `[[不存在的笔记]]` → 预览显示成"未创建"样式，点击提示"要不要创建"（提示条带「创建」按钮，确认后真的建出文件并打开）。
18. ✅ 建两篇同名笔记 → 在其中一篇里写 `[[同名]]` → 提示存在歧义（后端返回 `ambiguous = true`）。
19. ✅ 给一篇笔记加书签 → 用记事本打开该 .md → front-matter 里有 `starred: true`；
    删掉 `<库根>/.notehub/index.db` 重开应用 → 书签还在（验证 INV-1：用户语义必须落盘）。
20. ✅ 依次打开 3 篇笔记 → 左栏"最近打开"分区按倒序显示；关掉重开 → 仍然在。
21. ✅ 把一个**和库里某篇完全相同**的文件拖进来导入 → 库里多出一篇 "xxx (2).md"，
    原来的 `xxx.md` 内容一个字节都没变，两篇笔记的 id 不同。
22. ✅ 编辑器滚到中间 → 预览区同步滚到对应位置；把同步开关关掉 → 预览不再跟随。
23. ✅ 笔记里写一段 ```rust 代码 → 预览里关键字、字符串、函数名都被着色；
    代码块仍然带 `data-src-line`（滚动同步对代码块也生效）。
24. ✅ 按 Ctrl+K → 命令面板打开，列出全部命令；输入关键词能收窄；
    选中「切换到预览模式」回车 → 主区真的变成预览模式。
25. ✅ 顶栏「设置」→ 面板列出回收站保留期预设（7 / 30 / 90 / 永不）；
    点「90 天」→ `%APPDATA%/com.notehub.desktop/settings.json` 里真的变成 90。
26. ✅ 删一篇笔记进回收站 → 把它的时间改成"很久以前" → 开库 → 它被自动清理
    （索引里没有、磁盘上也没有）；还没到期的另一篇不受影响。
27. ✅ 打开一个库 → `<库根>/.notehub/` 下同时出现 `index.db` 和 `notehub.log`；
    库根多出一份 `.gitignore`，里面把索引/日志/回收站排除掉、
    但**没有**排除 `meta.json`；树里不出现任何系统文件；
    在库里手工新建一个 `.md` → 日志里出现**一次**「检测到外部改动，已同步 1 个节点」
    （不是循环刷屏，进程 CPU 占用正常）。
28. ✅ 打开一篇笔记 → **编辑器里看不到 front-matter**（正文第一行就是正文）；
    标题和标签在编辑器上方的「属性行」里。
29. ✅ 在属性行改标题 → 失焦 → 树上标题变了；用记事本打开 .md → front-matter 的 `title` 也变了。
30. ✅ 在属性行只改标签（不动标题）→ 失焦 → 树上标签变了，.md 里的 `tags` 也变了。
31. ✅ 用记事本给 .md 的 front-matter 加一个 `custom_field: 任意值` → 回到应用里随便改点正文并保存
    → 用记事本再看 → `custom_field` **还在**，字段顺序没乱。
32. ✅ 在正文**中间**点一下、打几个字 → 停手等 2 秒（自动保存） → **光标还在原来那行**，
    没有跳到页首；正文也没有被"重新载入"冲掉。
33. ✅ 编辑器滚到中间 → 预览跟着滚到对应位置（两边行号对齐）；
    把预览滚到中间 → 编辑器也跟着滚。
34. ✅ 笔记里写 `![](assets/示例图.png)`（图片放在笔记同级的 `assets/` 里）→ 预览**真的显示出图**
    （不是碎图图标）；中文文件名也一样能显示。
35. ✅ 笔记里写 `![](../../越界.png)`（指向库外）→ 预览给出**可见提示**（说明这个路径被拒绝），
    不是留一个碎图。
36. ✅ 把一张 PNG **粘贴**到编辑器里 → 提示条「已插入图片 xxx.png」，
    `<笔记目录>/assets/xxx.png` **真的落盘**，正文里多出 `![](assets/xxx.png)`，
    预览能显示，自动保存完成（状态栏变「已保存」）。
37. ✅ 笔记里写 `$E = mc^2$` → 预览渲染成公式；写 `$$\int_0^1 x\,dx$$` → 渲染成**块级**公式；
    写一句「今天花了 $100 买书」→ **`$100` 不被当成公式**（不误伤价钱）。
38. ✅ 笔记里写一段 `mermaid` 流程图 → 预览渲染成 **SVG 图形**（不是代码块），
    且仍带 `data-src-line`（滚动同步对流程图也生效）。
39. ✅ 在有图片 / 公式 / 流程图的笔记上滚动 → **双向滚动同步仍然正常**
    （这两类内容没有破坏行号对齐）。
40. ✅ 导出整库 ZIP → 解压后 `assets/` 目录里的图片**也在**；把 ZIP 导入到另一个库 → 图片同样被带走，
    且引用被自动改写成新的文件名。

### 14.1 GUI 验收为什么能做到自动化

界面验收不用靠肉眼一张张看。Tauri 2 在 Windows 上用 **WebView2** 渲染界面，
而 WebView2 支持通过环境变量打开 **Chrome DevTools Protocol** 端口：

```powershell
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=9333'
```

于是可以连进应用自己的 WebView，读真实 DOM、点真实按钮、截应用窗口的真实画面。
仓库里的 `scripts/cdp.mjs` 是一个**零依赖**的极简 CDP 客户端
（只用 Node 22+ 自带的全局 `WebSocket`），`scripts/check-*.mjs` 是配套的验收脚本。

**这条路不需要后台桌面**（Computer Use 的 shadow desktop），
所以在任何一台装了 Node 的机器上都能跑，适合做无人值守的界面回归。

---

## 15. 待决问题（实施前需要拍板）

> 这一节记录的是**还没拍板的事**。下表的"当前取值"就是代码里实际生效的值——
> 如果你以后想改，改这里 + 改对应代码，两边要同步。

| # | 问题 | 当前取值 | 改成别的会牵动什么 |
| --- | --- | --- | --- |
| Q1 | 应用名与包名 | `NoteHub` / `com.notehub.desktop` | 改包名会换掉**设置文件**的数据目录（`%APPDATA%\com.notehub.desktop\`）；索引库在笔记库内部，不受影响 |
| Q2 | 前端框架 | React 19 | 换 Vue 要重写全部 `src/components` 与 `src/store` |
| Q3 | 回收站保留期 | **30 天**（可改：7 / 30 / 90 天 / 永不）；开库时自动清理过期条目 | 改成"每周定时清理"要在应用常驻时加一个定时任务 |
| Q4 | 首次扫描是否回写 UUID 到用户文件 | **开**（`ScanOptions::write_back_ids`） | 关掉后外部新建的节点只能用路径标识，重命名会让引用失效 |
| Q5 | 是否支持多库窗口 | 一期单库 | 要把 `AppState` 里的 vault/db 从"单例"改成"按窗口 id 索引" |
| Q6 | 代码高亮用 Shiki 还是 highlight.js | **highlight.js**（纯 JS、同步、体积小；语言包动态加载，只注册常用语言） | 换成 Shiki 要处理 WASM 加载与离线缓存，代码块渲染会变成异步 |
| Q7 | 拖拽库 | **原生 HTML5 Drag & Drop**（不引 `@dnd-kit`） | 换成 `@dnd-kit` 的话，`TreeNode.tsx` 的拖拽事件要重写 |
| Q8 | 双链歧义的处理 | 指向**最近更新**的那个同名笔记，并返回 `ambiguous = true` 提示前端 | 改成"提示用户手动选择"需要前端加一个选择弹层 |
| Q9 | 导入时目标位置被占用 | 自动加序号（`名字 (2).md`），**绝不覆盖** | 想改成"提示用户改名"需要前端在导入前先做一次冲突预检 |
| Q10 | 外部修改冲突的默认选项 | **不设默认项**：三选一弹窗（重新载入 / 保留我的（危险色）/ 另存为（主推）），按 Esc 什么都不做 | 想改成"默认高亮重新载入"或"允许静默重载"要改 `ConflictDialog.tsx` 与 `useExternalChangeWatch.ts` |
| Q11 | 应用设置存在哪 | `%APPDATA%/com.notehub.desktop/settings.json`（独立 JSON，不进索引库） | 放进 SQLite 的 `app_settings` 表也行，但"重建索引"会误伤用户偏好 |
| Q12 | **索引库与日志放在哪** | **用户自己的笔记库里**：`<库根>/.notehub/index.db` + `<库根>/.notehub/notehub.log`；打开库时自动在库根维护 `.gitignore` 排除它们 | 改回系统应用数据目录（`%APPDATA%\com.notehub.desktop\`）也行，但用户根本找不到、出问题没法直接看；此时 `fs::gitignore` 与 `fs::watcher::is_app_meta_path` 的过滤就可以撤掉了 |
| Q13 | **front-matter 要不要给用户看** | **不给看**（v0.4.0 起）：编辑器只编辑正文，元数据由后端保管；标题和标签走界面上的「属性行」 | 想让用户直接手改 YAML，就要接受"误删 `---` → 元数据被重建 → 自定义字段全丢"这个风险；折中方案是加一个"显示元数据"开关，但那样又会把"自动保存改 `updated:` → 误判外部改动"的问题带回来（除非外部改动检测改成比正文，那开关倒是可以加） |
| Q14 | **图片素材要不要「进管理」** | **不进**：素材不进回收站、不建素材索引、不出现在目录树、不参与搜索；只按「笔记同级的 `assets/` 目录 + 相对路径引用」这一条轻量规则工作 | 想进管理就得给素材建节点（进 `nodes` 表）、定删除策略（图片被删了，引用它的笔记怎么办？）、定索引（几百张图要不要做缩略图 / 去重 / 相似图？）——这三件各自都不小，对「本地笔记」这个场景收益也不明显。**当前取舍**：删笔记时 `assets/` 里的图片**原地保留**（孤儿图片不会被自动清掉，需要用户自己删）；导入时素材跟着笔记走并自动改写引用 |

---

## 附录 A · 术语表

| 术语 | 含义 |
| --- | --- |
| **Vault（库）** | 用户存放笔记的根目录，里面只有 .md 文件和少量侧车文件 |
| **front-matter** | Markdown 文件开头被 `---` 包住的 YAML 元数据块 |
| **sidecar（侧车文件）** | 放在文件夹里的小元数据文件 `.notehub/meta.json`，存放该文件夹的 ID/图标/排序 |
| **邻接表** | 用 `parent_id` 外键表示树结构的存储方式（D3） |
| **FTS5** | SQLite 内置的全文搜索引擎，支持倒排索引、片段提取、BM25 排序 |
| **bigram（双字）** | 把文本切成相邻两字一组，如"笔记软件" → `笔记 记软 软件` |
| **BM25** | 全文检索的结果排序算法，字段短、命中多的排前面 |
| **WAL** | SQLite 的 Write-Ahead Logging 模式，读写不互相阻塞 |
| **debounce（去抖）** | 事件密集触发时，只在停止 N 毫秒后才真正执行 |
| **Tauri command** | 后端暴露给前端调用的函数，通过 `invoke()` 跨进程调用 |
| **DTO** | Data Transfer Object，前后端传输用的专用数据结构 |

## 附录 B · 依赖清单（版本已实测核对）

> 这张表只列**最终真的进了 `Cargo.toml` / `package.json`** 的依赖。
> 评估过但最后没用的（例如 `@dnd-kit/core`）不列，避免你照着去装一堆用不上的包。

| 层级 | crate / 包 | 版本 | 用途 |
| --- | --- | --- | --- |
| 框架 | `tauri` | 2.13.1 | 桌面外壳（rust-version 1.92，本机 1.100.1 满足） |
| 框架 | `tauri-plugin-dialog` | 2.x | 原生"打开目录 / 另存为 / 打开文件"对话框 |
| 数据库 | `rusqlite` | 0.44.0 | SQLite 封装；`features = ["bundled"]`（bundled 已确认启用 `SQLITE_ENABLE_FTS5`，不依赖系统 sqlite3.dll） |
| 标识 | `uuid` | 1.30.0 | UUID v7（`features = ["v7"]`，自动含 `rng`） |
| YAML | `serde_norway` | 0.9 | front-matter 解析与**保序**序列化（`serde_yaml` 已被官方归档） |
| 文件 | `notify` | 8.x | 文件监听（外部编辑器改动后同步索引） |
| 文件 | `walkdir` | 2.x | 目录遍历（扫描器） |
| 校验 | `sha2` | 0.10 | 内容哈希（增量索引判定） |
| 压缩 | `zip` | 2.x | 导入导出 ZIP（解压时用 `enclosed_name()` 防 zip-slip） |
| 时间 | `chrono` | 0.4 | front-matter 里的 ISO8601 时间戳 |
| 错误 | `thiserror` | 2.x | 统一错误模型 `AppError` |
| 日志 | `tracing` + `tracing-subscriber` | 0.1 / 0.3 | 结构化日志 |
| 并发 | `parking_lot` | 0.12 | 全局状态互斥锁（无 poison 机制，少一层 unwrap） |
| 前端 | `react` + `react-dom` | 19.x | UI 框架 |
| 前端 | `typescript` + `vite` | 5.x / 7.x | 类型系统与构建 |
| 编辑器 | `@codemirror/state` `@codemirror/view` `@codemirror/lang-markdown` `@codemirror/search` | 6.x | 编辑器内核 |
| 渲染 | `markdown-it` | 14.x | 预览渲染（双链是自写插件；**代码块也是自写渲染规则**，见 §9.5） |
| 高亮 | `highlight.js` | 11.13.0 | 代码高亮（纯 JS；语言包动态 `import()`，只注册常用语言） |
| 状态 | `zustand` | 5.x | 前端状态 |
| 图标 | `lucide-react` | 0.400.x | 界面图标 |

**评估过但没用上的**

| 候选 | 为什么没用 |
| --- | --- |
| `@dnd-kit/core` | 树拖拽用**原生 HTML5 Drag & Drop** 就够了，少一个依赖少一份心智负担（D7 补充决定） |
| `Shiki` | 代码高亮最终选了 highlight.js（纯 JS、体积小、离线友好）；Shiki 要处理 WASM 加载与离线缓存，代码块渲染会变成异步（§15 Q6） |
| `serde_yaml` | 已被官方归档，且不保证 `Mapping` 的插入顺序（我们要原样保留用户字段顺序） |
| `notify-debouncer-full` | 自己写去抖更可控，且能复用"自写登记簿"机制避免事件回环 |

---

## 附录 C · 想改 X，该动哪里（改动对照表）

给自学的你：想实现某个新需求时，先在这张表里定位要改的文件，再回到对应章节看设计。

| 想做的事 | 要改的文件 | 参考章节 |
| --- | --- | --- |
| 加一个新的后端接口 | `src-tauri/src/commands/xxx.rs` + `services/xxx.rs` + `src/api/client.ts` + `src/api/types.ts`，最后在 `commands/mod.rs` 注册 | §8 |
| 换一个数据库字段 | `db/schema.rs`（改 SQL）+ `db/repo/node_repo.rs`（改读写）+ `models/dto.rs`（改出参） | §4.1 |
| 支持新的 front-matter 字段 | `fs/parser.rs`（解析/写入）+ `fs/scanner.rs`（索引同步）+ `models/dto.rs` + 前端编辑器面板 | §4.2 |
| **改「编辑器显示什么」（正文 / 全文）** | `src/store/editorStore.ts` 的 `openNote`（`parseFrontMatter` 剥离）+ `src/components/editor/EditorPane.tsx` + `src/components/preview/PreviewPane.tsx`（**不能**二次剥离） | §4.2、§9.3 |
| **改属性行（标题 / 标签输入框）** | `src/components/editor/NoteMetaBar.tsx`（UI + 草稿逻辑）+ `src/styles/meta.css`（样式）+ `editorStore.updateMeta` | §9.3 |
| **改保存时 front-matter 怎么合并** | `src-tauri/src/services/note_service.rs` 的 `save_note` + `src-tauri/src/fs/parser.rs` 的 `serialize_raw`（坏 YAML 原文照抄） | §4.2、§6.2 |
| **改 front-matter 的剥离 / 拼接** | `src/components/preview/frontMatter.ts` 的 `parseFrontMatter` / `joinFrontMatter`（纯函数，改完直接跑 `pnpm test:frontend`） | §4.2、§6.2 |
| 改笔记的文件命名规则 | `fs/vault.rs`（路径拼接）+ `services/note_service.rs`（改名逻辑） | §4.3、§6.3 |
| 改排序规则 | `db/repo/node_repo.rs`（ORDER BY）+ `services/tree_service.rs` | D8 |
| 改搜索算法 / 加字段搜索 | `services/search_service.rs`（查询）+ `text.rs`（分词展开 + MATCH 串构造） | §6.7、D5 |
| 加一个新的搜索语法 | `text.rs` 的 `build_match_query` | §6.7 |
| 换编辑器（CodeMirror → Monaco） | `src/components/editor/*` + `src/hooks/useScrollSync.ts` + `src/lib/scrollSync.ts` | §9.3 |
| 改滚动同步的对齐算法 | `src/lib/scrollSync.ts`（纯算法，零依赖，改完直接跑 `pnpm test:frontend`） | §9.3 |
| **改滚动同步取「可见首行」的方式** | `src/hooks/useScrollSync.ts` 的 `firstVisibleLine`（**别用 `viewportLineBlocks[0]`**，那是"已渲染"的第一行） | §9.3 |
| 加新的 markdown 插件 | `src/components/preview/markdownIt.ts`（总入口，负责装配下面各插件） | §9.3 |
| 改代码块长什么样 | `src/components/preview/markdownIt.ts` 的 `installFenceRenderer` + `src/styles/code.css` | §9.5 |
| 加一种高亮语言 / 换高亮引擎 | `src/components/preview/highlight.ts`（语言注册 + 动态 import） | §9.5、§15 Q6 |
| 改命令面板里有哪些命令 | `src/lib/commands.ts` 的 `buildCommands()` | §9.4 |
| 改模糊搜索的打分规则 | `src/lib/fuzzy.ts`（纯函数，改完直接跑 `pnpm test:frontend`） | §9.4 |
| 改"新建物放到哪"的规则 | `src/lib/createTarget.ts` 的 `resolveCreateTarget` | §9.1 |
| 实现双向链接的显示样式 | `src/components/preview/markdownIt.ts` 的 `wikilinkPlugin` + `services/wikilink_service.rs` 的解析 + `src/store/wikilinkStore.ts` 的标题表 | §6.6、§9.6 |
| 改树的 UI 交互（拖拽/右键菜单） | `src/components/tree/*` | §9.1、§9.2 |
| 加一种应用设置 | `src-tauri/src/settings.rs`（读写）+ `src-tauri/src/commands/settings.rs`（暴露）+ `src/components/common/SettingsPanel.tsx` | §8.1 |
| 改回收站保留期 / 清理策略 | `src-tauri/src/services/note_service.rs` 的 `delete_to_trash` / `empty_trash` / `purge_expired_trash` | D6、§6.4 |
| 改"什么时候自动清理过期条目" | `src-tauri/src/commands/vault.rs` 的 `open_vault_impl`（开库时触发） | D6、§6.4 |
| 加导入导出格式 | `services/backup_service.rs`（`export` / `import`）+ `commands/backup.rs` | §6.5 |
| 调整性能（扫描慢/搜索慢） | `fs/scanner.rs`（扫描）、`text.rs`（查询串构造）、`db/repo/node_repo.rs`（索引） | §10 |
| 改双链的匹配规则（歧义怎么处理） | `services/wikilink_service.rs` 的 `resolve` | §6.6 |
| 改冲突对话框的选项 / 文案 | `src/components/common/ConflictDialog.tsx` + `src/hooks/useExternalChangeWatch.ts`（判定逻辑） | §5.4 |
| 改"外部改动怎么算冲突"（静默重载的门槛） | `src/hooks/useExternalChangeWatch.ts` 的三分支判定 | §5.4 |
| 改"替换编辑器内容"的方式 | `src/store/editorStore.ts` 的 `requestExternalContent` + `src/components/editor/EditorPane.tsx` 的执行 effect | §5.4 |
| **改「静默重载后光标停在哪」** | `src/components/editor/EditorPane.tsx` 的 `pendingExternalContent` effect（`Math.min(anchor, limit)` 夹住位置） | §5.4、§9.3 |
| **改「切换笔记前要不要先落盘」** | `src/store/editorStore.ts` 的 `openNote`（`await current.save()`，防抖期内切换会丢改动） | §6.2 |
| **改索引库 / 日志放哪** | `src-tauri/src/fs/vault.rs` 的 `index_db_path` / `log_file_path` + `src-tauri/src/db/pool.rs` 的 `open` | D1、§4.3、§15 Q12 |
| **改"哪些文件进 Git、哪些不进"** | `src-tauri/src/fs/gitignore.rs` 的 `IGNORED_ENTRIES` + `build_block` | D1、§4.3 |
| **改监听器忽略哪些路径** | `src-tauri/src/fs/watcher.rs` 的 `is_app_meta_path` | D1、§5.5 |
| **改日志写在哪、怎么滚动** | `src-tauri/src/logging.rs`（`attach_to_vault` / `rotate_if_too_big` / `MAX_LOG_BYTES`） | §4.3 |
| **改图片怎么显示**（相对路径 → 协议 URL） | `src/lib/assetPath.ts`（路径解析，纯函数）+ `src/components/preview/imageRule.ts`（markdown-it 的 image 规则）+ `src/components/preview/markdownIt.ts`（接线） | §6.9、§9.3 |
| **改图片怎么插入**（粘贴 / 拖拽） | `src/components/editor/imageDrop.ts`（CodeMirror DOM 事件）+ `src-tauri/src/commands/asset.rs`（`save_asset`）+ `src-tauri/src/services/asset_service.rs`（落盘 + 去重） | §6.8 |
| **改素材存哪、允许什么扩展名** | `src-tauri/src/fs/asset.rs`（`ASSETS_DIR` / `MAX_ASSET_BYTES` / 扩展名白名单 / `sanitize_file_name` / `unique_path`） | §4.3、§6.8 |
| **改 `nhasset://` 协议的行为**（加文件类型、改安全响应头） | `src-tauri/src/asset_protocol.rs`（校验 + 响应头）+ `src-tauri/src/lib.rs`（`register_uri_scheme_protocol`）+ `src-tauri/src/commands/vault.rs`（开库时同步库根） | §6.9 |
| **改公式的渲染规则**（支持新语法 / 放宽 `$` 的防误伤） | `src/components/preview/katexPlugin.ts`（块级 + 内联两条规则） | §9.3 |
| **换公式引擎**（KaTeX → MathJax） | `src/components/preview/katexPlugin.ts` + `src/main.tsx`（KaTeX 样式）+ `package.json` | §9.3 |
| **改流程图的渲染方式**（图表类型 / 主题 / 安全级别） | `src/components/preview/mermaidPlugin.ts`（占位规则 + 异步渲染 + SVG 缓存） | §9.3 |
| **改导入导出时怎么处理图片** | `src-tauri/src/services/backup_service.rs`（`copy_asset_into` / `rewrite_asset_refs`） | §6.5 |
| 换掉整个存储方案 | ⚠️ 需要重写 `db/`+`fs/`，先回看 D1 的不变量 | §2 D1 |

## 附录 D · 理解自测题（不看文档作答）

1. 为什么笔记 ID 要用 UUID 而不是文件路径？如果 ID 用路径，改一次文件名会影响哪些功能？
2. "只把书签标记存在 SQLite 里"违反哪条不变量？现在的代码是怎么规避的？
3. SQLite 索引库放在 Vault 里的 `.notehub/` 目录。这样做的好处是什么？
   代价是什么？代码里怎么解决这个代价？（提示：两个方向各想一想）
4. 邻接表下，把文件夹 A 移动到它的子文件夹 B 里面，会造成什么问题？代码里怎么拦？
5. SQLite FTS5 的 `unicode61` 分词器对中文"笔记软件"会产生几个 token？为什么搜"笔记"搜不到？
6. 应用保存文件 → 触发文件监听 → 又触发索引更新，这个循环靠哪三重机制收敛？
7. 为什么删除文件要"移动到 trash 目录"而不是直接删？
8. 用户在 VSCode 里改了一篇正在编辑的笔记，应用应该怎么做？为什么不能静默重新加载？
9. front-matter 里的用户自定义字段（如 `custom_field`）在保存时为什么不能丢？
10. 如果把整个 `.db` 文件删掉再打开应用，会发生什么？用户的笔记会丢吗？为什么？
11. 导入一个和库里某篇笔记**内容完全相同**的文件（比如复制粘贴出来的副本），
    它的 `id:` 字段会和原件一样。导入逻辑为什么要重新分配 id？不重新分配会出什么乱子？
12. 为什么"重名加序号"必须加在扩展名**之前**（`笔记 (2).md` 而不是 `笔记.md (2)`）？
13. 导出 ZIP 时，ZIP 里的条目名为什么用"库内相对路径"而不是"文件名"？
14. 解压一个来路不明的 ZIP 时，`entry.enclosed_name()` 挡住了什么攻击？
15. 库里有两篇同名笔记时，`[[标题]]` 双链应该指向哪一篇？后端怎么告诉前端"这里有歧义"？
16. 双链解析为什么先按**标题**匹配、匹配不到再回退按**文件名**匹配，而不是反过来？
17. 冲突对话框的三个选项各自会丢掉什么？为什么"另存为"是主推按钮而"保留我的"要标成危险色？
18. "重新载入"时，为什么不能直接改 store 里的 `content`？编辑器（CodeMirror）和 store 哪个才是真相？
    「请求 + 回执」模式的两步分别由谁执行？
19. 代码高亮为什么选 highlight.js 而不是 Shiki？各自的取舍是什么？
20. markdown-it 的 `highlight` 选项明明能返回 HTML，为什么这里还要自己写一套 fence 渲染规则？
21. 命令面板的命令表为什么写成函数 `buildCommands()`，而不是一个常量数组？
22. 模糊搜索（子序列匹配）为什么自己写，不引现成的 cmdk 之类的库？
23. 应用设置为什么存独立的 `settings.json`，而不是放进 SQLite 索引库？
24. 回收站过期条目的自动清理，触发点为什么是"打开笔记库"这个时刻？
25. `purge_expired_trash` 的返回计数为什么按 `expired.len()` 算，而不是累加每条 `DELETE` 的影响行数？
26. 修改设置时为什么"先落盘、再改内存"？反过来会怎样？
27. 索引库放进了笔记库的 `.notehub/` 目录，这给**文件监听器**带来了什么新风险？
    代码里怎么挡住的？
28. `.notehub/` 里既有 `index.db`（不要进 Git）又有 `meta.json`（要进 Git），
    自动生成 `.gitignore` 时怎么区分？为什么要用标记行框起来？
29. 升级时旧版本留在 `%APPDATA%` 的索引还在，新版本为什么不用它？
    搬过来的时候为什么连 `-wal` / `-shm` 也要一起搬？
30. **"编辑时光标跳到页首"的根因是什么？** 完整的因果链是哪几环？
    为什么"把 front-matter 藏起来"能**从结构上**杜绝它，
    而不是靠事后打补丁？
31. front-matter 藏起来之后，标题和标签怎么改？为什么要有「属性行」这个东西，
    而不是让用户去改一个 JSON 设置文件？
32. 如果用户把 front-matter 写坏了（少了个引号），应用应该**重建**它还是**保留原文**？
    各自会丢什么？（提示：想想用户自己写的 `custom_field:`）
33. 外部改动检测为什么改成比**正文**而不是整篇文件？改掉之后**失去了**什么能力？
34. 滚动同步里"编辑器视口顶部的行号"怎么取？为什么不能用 `view.viewportLineBlocks[0]`？
    用错了会导致两个方向分别出现什么症状？
35. 为什么属性行的草稿只在 `uid` 变化时重置？如果把 `title` / `tags` 也放进依赖会怎样？
36. 图片为什么存到「笔记同级的 `assets/` 目录」，而不是库根统一的 `assets/`？换位置会牵动什么？
37. 为什么图片**不进索引**（不建节点、不进目录树、不参与搜索）？这么做放弃了什么？
38. `nhasset://` 这条协议为什么必须自己写？Tauri 内置的 `asset:` 协议差在哪？
39. 为什么图片路径要「先解码、再解析、最后只编码一次」？双重编码会发生什么？
40. `javascript%3Aalert(1)` 为什么能骗过 markdown-it 的 `validateLink`？我们怎么堵的？
41. 为什么 `C:/Windows/x.png` 会被通用 URL 解析当成外链？代码里怎么判？
42. 公式的 `$` 为什么要三条防误伤规则？各挡的是什么？
43. 为什么 KaTeX 用 `trust: false` 和 `throwOnError: false`？
44. Mermaid 为什么要「同步占位 + 异步渲染」两步？SVG 缓存解决什么问题？
45. 粘贴图片时，CodeMirror 的 DOM 事件处理函数为什么必须**同步**返回？耗时活放到哪了？

<details>
<summary>参考答案（点击展开）</summary>

1. 路径会随重命名/移动而改变，导致双链、书签、最近打开、搜索历史全部失效。UUID v7 与路径解耦，且时间有序利于索引。
2. 违反 INV-1（用户语义必须落盘）。删库重建索引后书签就永久丢了，没法从 Vault 还原。
   现在的代码里：笔记的书签写进 front-matter 的 `starred: true`，
   文件夹的书签写进侧车文件 `.notehub/meta.json` 的 `"starred": true`；
   扫描器重建索引时会从这两个地方**读回来**（`fs/parser.rs` 的 `get_bool` 兼容布尔与字符串两种写法）。
3. **好处**：用户在自己的笔记库里就能找到索引和日志，一眼就能看到，不用去翻系统目录；
   出问题时可以直接打开看、可以直接删（索引是派生数据，删了会自动重建）。
   **代价**：索引是二进制文件，每台设备的内容都不一样，进了 Git 必然冲突；
   而且应用每写一次索引就改一次 `.notehub/index.db`，
   监听器是递归监听库根的 → 会形成"写索引 → 触发扫描 → 再写索引"的死循环。
   **解决**：
   - 打开库时在库根**自动维护一份 `.gitignore`**，把索引/日志/回收站排除掉
     （但 `meta.json` 是用户数据，不能排除）；
   - 监听器显式忽略**库根**的 `.notehub/` 目录（`fs::watcher::is_app_meta_path`）。
4. 会形成环（parent 链自指），导致树遍历死循环 / 祖先回溯无限循环。拦截方法：沿 parent 链从目标父节点向上回溯，若遇到自身 uid 则返回 `CycleDetected` 错误。
5. 1 个 token。unicode61 把连续 CJK 当成一个词，所以"笔记"是另一个 token，匹配不上。对策：索引侧存「单字 + 双字」，查询侧只用双字短语。
6. ① 内容哈希幂等（hash 相同直接跳过）；② 自写登记簿（自己写的文件事件被消费掉）；③ 全局写锁串行化（改文件+改索引同一临界区）。
7. 移动让"撤销删除"变成一次普通文件移动，不需要保留内容副本；即使数据库丢失也能找回文件。
8. 弹出冲突提示，让用户选"重新载入 / 覆盖 / 另存为"。静默重载会丢掉用户尚未保存的编辑，静默覆盖会丢掉外部编辑。
9. front-matter 属于用户数据，应用只管理自己那几个字段（id/updated），未知字段必须原样保留（保序序列化）。
10. 触发全量扫描重建索引，笔记一个都不会丢——因为正文、元数据、ID 全在文件系统里。索引里的 UUID 缺失的会被回写进 md 文件。唯一会丢的是纯 UI 瞬态状态（展开/折叠），符合预期。
11. 因为 `nodes.uid` 是 UNIQUE 的，两篇笔记共享一个 UUID 会让书签、双链、重命名全部串在一起
    （改 A 的标题，B 的标题也变了）。导入流程的做法是：先复制文件（同名加序号，不覆盖原件），
    再触发一次扫描；扫描器发现文件里的 id 已被占用，就生成新 UUID 并**写回文件**。
12. 因为扫描器判断"这是不是一个 Markdown 文件"用的是**扩展名是否恰好是 `md`**。
    `笔记.md (2)` 的扩展名是 `md (2)`，会被判定成非 Markdown，于是这个文件**永远进不了索引**——
    导入的笔记就"凭空消失"了。所以顺序必须是：拆主干 → 加序号 → 拼回扩展名。
13. 用相对路径才能保住目录结构：导出"项目"这个文件夹，ZIP 里应该是 `项目/需求.md`、`项目/设计.md`，
    解压出来还是完整的"项目"目录；如果只写文件名，解压后全堆在根目录，结构就没了。
14. 挡住 **zip slip**：恶意 ZIP 里的条目名可能是 `../../evil.exe`，直接拼路径会写到目标目录外面。
    `enclosed_name()` 对含 `..` / 绝对路径的条目返回 `None`，直接跳过该条目。
15. 指向**最近更新的那一篇**（按 `updated_at` 倒序取第一个），同时把 `ambiguous` 置为 `true`，
    前端据此提示"存在多个同名笔记"。这样既不阻塞用户，又能暴露歧义。
16. 因为用户写 `[[Tauri 架构]]` 时的**意图是按标题引用**——标题是他在界面里看到的那个名字。
    文件名（slug）只是磁盘上的实现细节，用户可能改过 front-matter 里的标题而文件名没变
    （或反之）。先按标题找是主路径，找不到再回退按文件名找，是为了让"用户记得哪个就用哪个"。
17. 「重新载入」丢掉的是**用户未保存的改动**；「保留我的」丢掉的是**外部程序的那份改动**；
    「另存为」两边都不丢（只是多一个文件），所以它是唯一"无脑选也不会后悔"的选项，做成主推。
    「保留我的」会把磁盘上别人的劳动成果直接盖掉，属于不可逆操作，所以标成危险色（红色）。
18. **CodeMirror 的文档才是真相**，store 里的 `content` 只是它的镜像。
    直接改镜像的话屏幕上的编辑器纹丝不动，用户再敲一下键盘，
    旧内容就被推回 store，外部改动等于被冲掉了——用户以为"没生效"。
    所以走「请求 + 回执」：
    第一步 `requestExternalContent(内容)` 把请求写进 store；
    第二步 `EditorPane`（它手里握着 CodeMirror 视图）真正替换文档，
    再调 `applyExternalContent(内容)` 把镜像同步回去，最后 `clearExternalContentRequest()` 清掉请求。
19. **highlight.js** 是纯 JS 实现，语言包可以按需 `import()` 动态加载，
    打包体积只增加约 60KB，离线也能用。
    **Shiki** 用 WASM 跑 TextMate 语法引擎，着色更准，但体积大一到几个 MB，
    而且 WASM 文件离线环境还要额外缓存。离线桌面软件用 WASM 不划算，所以选 highlight.js。
    代价是语法定义不如 TextMate 全，个别冷门语言着色不完美——本地笔记场景够用。
20. markdown-it 的 `highlight` 选项如果返回的字符串**以 `<pre` 开头**，
    markdown-it 会把它**原样吐出**，不再走自己的渲染流程——
    于是 `token.attrs` 上挂的 `data-src-line`（源码行号）就丢了。
    而滚动同步全靠 `data-src-line` 定位：行号没了，同步就会静默错位
    （编辑器在 A 处，预览却跳到 B 处，且不报任何错）。
    所以这里手写 `installFenceRenderer`：自己拼 `<pre>` + `<code>`，
    并把 `token.attrs` 里的 `data-src-line` 手动贴回去。
21. 因为**每条命令能不能用，取决于当前状态**：「切换到编辑模式」在已经是编辑模式时没有意义，
    「收藏 / 取消收藏当前笔记」得看当前笔记收藏了没有，「按标签筛选」得看有没有选中的标签。
    常量数组是写死的快照，打开面板时就过期了；`buildCommands()` 每次打开现算，
    拿到的永远是"此刻真的能用"的命令。
22. cmdk 是个完整的命令面板组件（带自己的样式、渲染、键盘管理），
    而这里只需要"一个打分函数"：把候选过滤 + 排序。
    自己写 `fuzzyMatch` / `fuzzySearch` 两个纯函数只有几十行、零依赖、零 import，
    能直接跑 `node --test`，不引依赖就没有升级与体积包袱。
23. 因为 SQLite 索引库是**派生产物**——它随时可能被删掉重建（§14 第 14 步就是删掉 .db 重开）。
    把用户偏好（回收站保留 30 天）放进去，重建索引时会被顺手清掉；
    而且"保留期"是**应用级**的，不属于任何一个笔记库，换库之后还得是 30 天。
    所以它单独存 `%APPDATA%/com.notehub.desktop/settings.json`，
    与 Vault、与索引库都无关。
24. 因为**应用不一定常驻**。桌面软件通常开着就一整天，但用户可能几天不开。
    如果靠定时器清理，就得在应用活着的时候定期跑；靠"开库时清理"则只要用户打开应用就一定会跑到，
    而且省掉了"应用在后台被唤醒"这类设计负担。代价是：一个长期不打开应用的用户，
    过期条目会在他下次打开时才被清掉——但对回收站来说，这个延迟完全可以接受。
25. 因为 `nodes.parent_uid` 上有 **`ON DELETE CASCADE`**：
    删掉一个文件夹时，它下面的子节点会被数据库**级联删掉**，
    那条 `DELETE` 的"影响行数"不等于 1。而按 `expired.len()`（要清理的条目总数）算，
    得到的才是"用户能看到被清掉了几条"的正确答案。
    这个 bug 是被集成测试（清理时文件夹里的笔记一起清掉）抓出来的——累加会少算。
26. 反过来的话（先改内存再落盘），一旦写文件失败，内存里的值已经变了，
    界面上显示的是"新值"，磁盘上还是"旧值"，用户重启应用发现设置又变回去了，
    **而应用从来没告诉过他保存失败**。
    先落盘再改内存：写失败就直接返回错误，内存一动不动，界面和磁盘始终一致。
27. **风险是死循环**。监听器是**递归**监听整个库根的，而应用每次写索引
    （SQLite 改 `index.db`）都会产生一个文件事件 → 触发重新扫描 →
    扫描又写索引 → 又产生事件……无限循环，CPU 100%、日志刷屏、界面卡死。
    挡法：监听器收到事件时先判断路径是不是落在**库根的 `.notehub/`** 下，
    是就直接跳过（`fs::watcher::is_app_meta_path`）。
    注意只排除**库根**这一层——子文件夹里的 `.notehub/meta.json` 是用户数据。
28. **靠"性质"区分，不靠文件名**：`meta.json` 存的是文件夹的稳定 UUID（§D2），
    换设备后如果 ID 变了，双链和书签就失效，所以它**必须**跟着笔记进 Git；
    `index.db` / `notehub.log` / `trash/` 则是每台设备各自的状态，进 Git 必然冲突。
    用**标记行**（`# >>> NoteHub 自动维护 >>>` … `# <<< NoteHub 自动维护 <<<`）框起来，
    是为了只替换自己那一段：用户已有的 `.gitignore` 规则一行都不能动。
    用标记行还有个好处——重复执行时能整段替换，保证规则清单是最新的。
29. **新位置一开始是空的**，而旧索引里存着这台设备的状态（比如"最近打开"历史）。
    不用它的话，用户升级后第一次开库要重建整个索引（大库要等好几秒），
    而且那些状态会丢。所以开库时把旧文件**复制**到新位置（复制不是移动——
    万一用户回退旧版本还能用；而且复制失败了顶多重建索引，笔记不会丢）。
    连 `-wal` / `-shm` 一起搬，是因为 SQLite 用 WAL 模式：
    最近写入的数据可能还留在预写日志文件里，真正的数据页才在 `.db` 里，
    只搬 `.db` 会丢掉最后几次写入。
30. **因果链**（每一环都必要）：
    ① 自动保存 → ② 后端更新 front-matter 的 `updated:` → ③ 磁盘内容 ≠ 前端记的"已保存内容"
    → ④ 外部改动检测误判为"有外部修改" → ⑤ 静默重新载入 → ⑥ 编辑器整篇替换，
    光标被置回 `anchor: 0` → **光标跳到页首**。
    旧代码里 ③ 比较的是**整篇文件**，所以应用每保存一次都会把自己判成外部改动。
    把 front-matter 藏起来之后，③ 比较的是**正文**，自动保存只动 front-matter → 正文没变
    → ④ 不成立 → ⑤⑥ 根本不会发生。
    **为什么说这是"结构上杜绝"**：不是加一个"别误判"的判断，而是让"磁盘和编辑器不一致"这件事
    **根本不可能由自动保存引起**——自动保存能改的东西（front-matter）和要比的东西（正文）不相交。
31. 标题和标签是**用户语义**，必须落盘、必须方便改。
    让用户改 JSON 设置文件等于把 YAML 的复杂度原样转嫁给用户；
    让用户直接编辑 YAML 又有"误删 `---`"的风险（见第 32 题）。
    「属性行」是第三条路：**界面上的普通输入框**，
    写完由后端合并进 front-matter，用户永远看不到 YAML。
32. **保留原文**（`serialize_raw`）。
    重建的话，用户自己写的 `custom_field:`、`nested:` 这些字段**全部消失**，
    而且用户根本不知道发生了什么（文件看起来"正常"，只是字段没了）。
    保留原文的代价是：这个文件的元数据暂时"读不出来"（`title` / `tags` 退化成文件名 / 无），
    但**正文一个字都没丢**，用户自己改两下就能修好。数据能修，字段被静默删掉就修不回来了。
33. **比正文**是为了消掉"自动保存改 `updated:`"这个假阳性。
    **失去的能力**："外部只改了 front-matter、没改正文"这种情况**不会弹提示**。
    但这个场景本来也没什么可提示的——外部程序改了标题和标签，
    `tree-changed` 事件会把新的标题和标签刷新到树上，信息不会丢。
34. `view.viewportLineBlocks` 是"**已渲染**的行块"。文档短的时候 CodeMirror 会把整篇都渲染，
    所以 `viewportLineBlocks[0]` 永远是第 1 行。
    用错了的**症状**：
    - 编辑器 → 预览：永远拿第 1 行去对齐 → 预览被一次次拽回顶部，看着像"预览不跟随"；
    - 预览 → 编辑器："编辑器已经停在这一行了吗"这个判断恒成立 → **什么都不做**。
    正确取法：`view.lineBlockAtHeight(view.scrollDOM.scrollTop)`
    （`scrollTop` 就是"文档顶端到视口顶端"的高度，`lineBlockAtHeight` 按文档坐标找行块）。
35. 如果把 `title` / `tags` 也放进依赖：保存成功后 store 会用后端返回的值回写
    → `useEffect` 触发 → 草稿被重置成旧值 → **用户刚打的字没了**。
    只依赖 `uid` 就只在"换笔记"时重置，同一篇笔记内的草稿始终由用户自己掌控。
36. **同级**的好处是图片和引用它的笔记**永远在一起**：把一篇笔记连同图片复制到别处，引用照常有效；
    相对路径也最短（`assets/x.png`，而不是一长串父目录）。
    如果统一放库根 `assets/`，引用就得写成 `../../assets/x.png`——笔记挪个位置引用就断了；
    而且库根一个 `assets/` 会变成「所有笔记的公共垃圾桶」，谁删都说不清。
37. 放弃的是**统一管理**（在应用里浏览所有图片、找重复图、批量清理孤儿图）。
    换来的是：图片**不是节点**，扫描器不扫 `assets/`，索引里没有它们 → 目录树干净、
    搜索不会被图片名污染、UUID / 父链 / 防环这些树的规则一条都不用改。
    代价是删笔记后 `assets/` 里会留下**孤儿图片**（没人引用了但文件还在），需要用户自己清。
38. Tauri 内置的 `asset:` 协议要额外拉一个 `http-range` crate（做 HTTP Range 请求、支持视频拖进度），
    而本机离线 cargo 缓存里没有——一加依赖，`cargo build --offline` **直接失败**，整个项目编译不出来。
    自己写只要几十行，而且安全检查（扩展名白名单、越界拦截、`nosniff`、CSP）完全在我们手里。
39. markdown-it 的 image 规则在**分词阶段**就对 src 调了一次 `normalizeLink`，
    把中文和空格变成 `%E7%A4%BA…`。我们再编码一次就成了 `%25E7%A4%BA…`（**双重编码**），
    后端解码一次得到的还是 `%E7%A4%BA…` 而不是中文，文件根本找不到 → 图裂了。
    所以顺序必须是 **解码 → 解析路径 → 编码一次**。
40. `validateLink` 看的是**编码后**的字符串。`javascript%3Aalert(1)` 里没有连续的 `javascript:`，
    看起来像普通路径，于是被放行；真正解码后却是 `javascript:alert(1)`。
    我们自己的 image 规则里**解码之后又校验一次协议**（只允许 `http/https` 与库内相对路径），所以它进不了 `src`。
41. 通用 URL 解析按 RFC 把 `C:` 当成 scheme（协议名），于是 `C:/Windows/x.png` 被判成「外部链接」。
    如果只按「有没有 `://`」「是不是 `//` 开头」来判断库内路径，这种盘符路径就会**绕过全部检查**。
    所以必须先判**盘符**（`/^[a-zA-Z]:/`）和绝对路径，再判是不是库内相对路径。
42. 三条规则各挡一种误伤：① 开头 `$` 后不能是空格——否则普通句子里的 `$` 容易配对；
    ② 开头 `$` 后不能是数字——`$100` 是价钱；③ 结尾 `$` 前不能是空格——`$100 和 $200` 不会被误配成公式。
    放宽任何一条，都会把普通文本吃成公式。
43. `trust: false` 关掉的是 `\href`、`\includegraphics` 这类**能引入外部资源**的命令——
    开着的话，笔记里一句 `\href{javascript:...}` 就能在预览里执行脚本
    （笔记内容是用户从别处粘来的，不该有执行权）。
    `throwOnError: false` 让**写错的公式**显示成红色源码，而不是抛异常把整个预览区炸掉——
    一个公式写错不该让整篇笔记看不到。
44. markdown-it 的 `render()` 是**同步**的，而 mermaid 要动态加载图表类型、要量文字算布局，是**异步**的。
    所以：同步阶段（fence 规则）只输出一个占位 `<div>`，源码放在 `data-mermaid` 属性里；
    等 HTML 挂到页面上之后（`useEffect`）再去找这些占位块，一个一个渲染成 SVG。
    **SVG 按源码做缓存**，同一张图在多次重渲染之间不重复画——
    用户每敲一个字都会触发一次预览重渲染，不缓存的话会卡到无法打字。
45. CodeMirror 的 DOM 事件处理函数必须**同步**返回，
    因为「要不要阻止默认行为（preventDefault）」得在事件派发的那一刻就决定，
    等到异步任务里再决定就晚了。所以事件处理函数只做两件事：拦住粘贴/拖拽、记下光标位置；
    真正耗时的活（读文件 → 存盘 → 插入 Markdown）放到后台异步做。

</details>

---

## 附录 E · 界面验收（CDP）

**这一节讲的是"怎么不靠肉眼验收界面"**，是本项目实测下来最有用的一个技巧。

### E.1 原理

Tauri 2 在 Windows 上用 **WebView2**（系统的 Edge 内核）渲染界面。WebView2 支持通过环境变量
`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` 追加浏览器启动参数，其中包括
`--remote-debugging-port=<端口>`。打开之后，WebView2 就会暴露一个
**Chrome DevTools Protocol** 端点——和 Chrome 的远程调试一模一样。

于是我们可以：

1. 用 CDP 连进应用自己的 WebView；
2. `Runtime.evaluate` 执行 JS，读真实 DOM、点真实按钮；
3. `Page.captureScreenshot` 截下应用窗口的**真实画面**。

### E.2 用法

```powershell
# 启动应用并打开调试端口
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=9333'
& 'src-tauri\target\release\notehub.exe' '你的笔记库'

# 另开一个终端
node scripts/cdp.mjs targets              # 列出可调试的页面
node scripts/cdp.mjs shot out.png         # 截图应用界面
node scripts/cdp.mjs eval-file test.mjs   # 执行一段 JS
```

`scripts/cdp.mjs` 是**零依赖**的极简 CDP 客户端：只用 Node 22+ 自带的全局 `WebSocket`，
自己实现"按 id 发命令、按 id 收结果"，不装 puppeteer、不下载 Chromium。

**为什么用 `eval-file` 而不是 `eval`**：PowerShell 的引号转义会把 JS 里的
`'...'`、`\"...\"` 搅乱。从文件读就没有这个问题。

### E.3 配套的验收脚本

| 脚本 | 验什么 |
| --- | --- |
| `check-1-wikilink.mjs` | 双链渲染属性 + 点击跳转 |
| `check-2-missing-wikilink.mjs` | 不存在的双链 → 提示条 |
| `check-3-create-from-wikilink.mjs` | 点「创建」真的建出笔记 |
| `check-4-star.mjs` | 加书签 + 书签面板 |
| `check-5-backup.mjs` | 导入/导出面板结构与可用性 |
| `check-6-scrollsync.mjs` | 双向滚动同步 |
| `check-7-sync-toggle.mjs` | 同步开关 |
| `check-8-count-fix.mjs` | 状态栏计数自动刷新 |
| `check-9-conflict.mjs` | 冲突对话框出现 + 三个按钮都在 |
| `check-10-prep-conflict.mjs` | 冲突场景的前置：打开笔记并聚焦编辑器 |
| `check-11-reload.mjs` | 点「重新载入」→ 编辑器真的换成磁盘内容 |
| `check-12-ambiguous-wikilink.mjs` | 同名双链 → 跳到最近更新的那篇 + 弹歧义提示 |
| `check-13-keep-mine.mjs` | 点「保留我的」→ 我的版本被写回磁盘 |
| `check-14-bigdoc-perf.mjs` | 一万字文档的滚动同步性能（延迟 / 长任务 / 掉帧） |
| `check-15-open-backup.mjs` | 打开「导入 / 导出」面板并点某个入口（把原生对话框叫出来） |
| `check-16-import-result.mjs` | 导入完成后的提示条与目录树 |
| `check-17-code-highlight.mjs` | 代码高亮：token 类别、无语言时的降级、**代码块保留 `data-src-line`** |
| `check-18-command-palette.mjs` | 命令面板：Ctrl+K 打开、命令条数、过滤收窄、快捷键提示 |
| `check-18b-palette-exec.mjs` | 命令面板：输入关键词后候选是否只剩目标命令 |
| `check-19-settings.mjs` | 设置面板：保留期预设的高亮状态、ID 回写开关、立即清理按钮 |
| `check-19b-open-settings.mjs` | 顶栏「设置」按钮 → 面板真的出现 |
| `check-19c-pick-retention.mjs` | 点「90 天」→ 高亮切过去 + 提示条「设置已保存」 |
| `check-19d-restore-and-purge.mjs` | 恢复 30 天 + 点「立即清理过期条目」→ 走通前端→后端→磁盘整条链路 |
| `check-20-index-in-vault.mjs` | 索引搬进笔记库后：树里没有系统文件、状态栏计数正常、外部新建的笔记已同步 |
| `check-21b-open.mjs` | 打开笔记后：**编辑器里没有 front-matter**、属性行显示标题/标签、预览与编辑器首行对齐 |
| `check-21d-cursor.mjs` | **编辑时光标不跳页首**：在正文中间打字 → 等自动保存 → 光标仍在原位、文档没被静默重载 |
| `check-21e2-metabar.mjs` | 属性行改标题 / 改标签 → 树上的标题与标签跟着更新 |
| `check-21f2-scrollsync.mjs` | 双向滚动同步：编辑器带动预览、预览带动编辑器 |
| `check-21g-syncdiag.mjs` | 滚动同步诊断：事件有没有发生、视口行号算得对不对 |
| `check-21k-probe.mjs` | 取"当前真正可见的第一行"的几种 API 对照（DOM 真值 vs `lineBlockAtHeight` vs `posAtCoords`） |
| `check-21l-align-and-bad.mjs` | 两边行号对齐（行号差 0）+ 坏 YAML 的 front-matter 保存后**原文照抄** |
| `check-21m-shot.mjs` | 截「编辑器只显示正文 + 属性行」的界面图 |
| `check-22-content.mjs` | 内容能力总检：图片真的加载出来（`naturalWidth`）/ 越界路径给可见提示 / 3 个 `.katex` 且块级带 `data-src-line` / `$100` 不被误判 / Mermaid 渲染成 SVG |
| `check-23-paste-image.mjs` | 粘贴插入图片：文件真的落盘到 `assets/`、正文多出 `![](assets/xxx.png)`、预览能显示、自动保存完成 |
| `make-test-png.mjs` | 纯 Node 造一张测试用 PNG（零依赖，给上面两个脚本当素材） |
| `run-conflict-scenario.ps1` | **冲突场景的端到端编排**（造场景 → 断言 → 截图），`-Action reload\|keepmine` |
| `run-native-dialog-scenario.ps1` | **原生文件对话框的端到端编排**（叫出对话框 → 填路径 → 确认 → 验产物），`-Mode export\|import` |
| `run-new-features-scenario.ps1` | **三个新功能的端到端编排**（代码高亮 → 命令面板 → 设置面板），`pwsh scripts/run-new-features-scenario.ps1` |
| `prepare-test-vault.ps1` | 重建界面验收用的测试夹具（含 20,685 字的长笔记、含 Rust 代码块） |
| `list-windows.ps1` | 列出桌面上的顶层窗口（找原生对话框用的小工具） |

### E.4 原生文件对话框：UIA 走不通，Win32 消息走得通

「导出」和「导入」的最后一步是 Windows 的**原生**文件对话框，它不在 WebView 里，
CDP 点不到。这条缺口是这样补上的：

1. **用 CDP 把对话框叫出来**（`check-15-open-backup.mjs` 点「整个笔记库（.zip）」）；
2. **用 Win32 枚举找到它**：`EnumWindows` 能看到所有 `WS_POPUP` 顶层窗口，
   包括**被主窗口拥有**的弹出窗口；
3. **用 `WM_SETTEXT` 写路径、`BM_CLICK` 点确认**：文件名输入框是子窗口类名 `Edit`，
   确认按钮是子窗口类名 `Button` 且控件 id = 1（IDOK，另有 id=2 是「取消」）。

**为什么 UI Automation 这条路走不通**（实测踩坑，值得记）：

- `AutomationElement.RootElement.FindAll(Children, ClassName = "#32770")` **返回 0 个**——
  UIA 的桌面根只列直接子窗口，而原生对话框是"被拥有的"，不在那一层。
  （改用 Win32 `EnumWindows` 找句柄，再 `AutomationElement.FromHandle(hwnd)` 就能拿到。）
- 就算拿到了元素，Windows 11 的「另存为」把控件放在 **XAML 宿主**里，
  UIA 把「文件名」输入框和「保存」按钮都报成 `ControlType.Pane`，
  既没有 `ValuePattern` 也没有 `InvokePattern`——**写不进去，也点不动**。
- 所以最终走的是 `SendMessage`：这三个变体都是 user32 的 `SendMessageW`，
  区别只在最后一个参数的编组方式，所以 **P/Invoke 必须写死 `EntryPoint = "SendMessageW"`**，
  否则运行时找不到入口点。

### E.5 踩过的坑

1. **切换笔记要轮询等**：点了树上的笔记后，状态栏不会立刻变（要等 IPC 回来 + 重渲染）。
   脚本里要写"等条件成立"，不能写死 `sleep(900)`。
2. **`waitFor` 要返回命中的元素本身**，不是布尔值——否则拿到的 `true` 上调 `.click()` 会炸。
3. **类名是 `wikilink--missing` 不是 `missing`**：`a.wikilink.missing` 选不中。
4. **「新建笔记」点开的是内联输入框**，不填标题不会真的建文件；
   而且 React 受控输入框必须走"原生 setter + 派发 input 事件"才能触发 `onChange`，
   直接改 `.value` 是不行的。
5. **造冲突场景必须"持续输入"**：自动保存是 800ms 防抖，只要用户还在打字它就一直被推后。
   一旦停下来让自动保存跑完，磁盘内容就等于已保存内容，
   场景就变成了"干净的编辑器被外部改了"（静默重新载入），**根本造不出冲突**。
   所以编排脚本要一边后台持续敲字，一边在第 3 秒从外部改文件。
6. **点按钮前要先停掉后台输入**：不然点完按钮后台还在打字，内容又变脏、
   自动保存又把新内容写回去，磁盘上的最终结果就没法归因到"我点的那一下"了。
   先杀掉输入进程，再点按钮，结论才是干净的。
7. **测性能要量客观量**："卡不卡顿"是主观词，换个编辑器/换套算法就没法对比了。
   所以用 `PerformanceObserver` 抓 **longtask**（>50ms 的主线程阻塞），
   再用 rAF 数**掉帧**——这样结论是可复现的数字，而不是"我感觉挺顺"。
8. **CodeMirror 只渲染看得见的行**：拿 `.cm-content` 的 `innerText.length` 当文档字数会严重偏小
   （2 万字的文档只量到 2 千多）。文档规模要以**文件**为准。
9. **markdown-it 的 `highlight` 选项返回 `<pre` 开头会丢掉 `token.attrs`**：
   markdown-it 会把它当"已经渲染好的 HTML"原样吐出，`data-src-line`（源码行号）就没了，
   滚动同步会**静默错位**。所以代码块自己写渲染规则（§9.5）。
10. **React 受控输入框不能直接改 `.value`**：命令面板的搜索框、设置面板的输入框都一样，
    必须走"原生 setter + 派发 `input` 事件"才能触发 React 的 `onChange`。
11. **Node 的类型剥离要求相对路径 import 必须带 `.ts` 扩展**：
    `import { x } from './foo'` 会报 `ERR_UNSUPPORTED_NODE_TYPESCRIPT_SYNTAX`，
    要写 `from './foo.ts'`。为此在 `tsconfig.json` 开了 `allowImportingTsExtensions`（配合 `noEmit`）。
12. **PowerShell 的 here-string 里含 ``` 会被吃掉**：`@"..."@` 会解释反引号，
    夹具脚本里要写 Markdown 代码块时必须用 `@'...'@`（单引号版不解释转义）。
13. **一段乱码（U+FFFD）要整串替换**：只替换第一个会留下残余，
    替换两次还会撞出"改名名是"这类重复字——最后得用精确字符串替换收尾。
    排查办法是按**码点**定位：`[char]0xFFFD`。
14. **长编排脚本会被 300 秒超时掐断**：一个脚本里串太多步骤时，
    后半段根本没执行。正确做法是把长编排**拆成几段短命令**分别跑，
    每段自己读自己的输出——宁可多跑两次，也不要"看起来跑完了"其实没跑。
15. **应用运行时日志文件被占用**：`gui-run.log` 正在被进程写，`rm` 会失败。
    先 `Stop-Process` 掉应用再删。
16. **在持有互斥锁的时候调用 `tracing::` 宏 = 自锁死锁**：
    日志 writer 内部要拿锁取文件句柄，如果调用方攥着同一把锁又打日志，
    同线程重入不可重入的 `parking_lot::Mutex` → **进程整个卡住**，
    而且**没有任何报错**（stderr 只多打了一行，之后再无输出）。
    正确写法：设置好句柄后**立刻 `drop(guard)`**，再打日志。
17. **`cargo build --release` 出来的 exe 是 dev 模式**：
    它会去连 `tauri.conf.json` 里的 `devUrl`（`http://localhost:1420`），
    没起 dev 服务器就白屏"无法访问此页面"，CDP 验收直接扑街。
    **GUI 验收必须用 `pnpm tauri build` 的产物**（tauri-cli 会把
    `frontendDist` 正确编进去）。
18. **改了 `tauri.conf.json` 之后，旧的 `msedgewebview2.exe` 进程会赖着不走**：
    CDP 端口是 WebView2 实例共享的，残留的旧标签页会把
    `cdp.mjs targets` 指向一个早就白屏的旧页面。
    验收前先 `Stop-Process` 掉所有 `msedgewebview2` 再启动应用。
19. **CDP 的 `Runtime.evaluate` 是在页面全局作用域里跑的**：
    顶层 `const` 会变成**全局词法绑定并一直活着**，
    下一次 eval 再声明同名常量就报 `Identifier 'x' has already been declared`。
    所以每份验收脚本都要把代码**包进 IIFE**（`(() => { ... })()`），
    让 `const` 只活这一次。
20. **用 `scrollTop = x` + 手工派发 scroll 事件测滚动同步会失真**：
    合成事件的 `isTrusted` 是 false，CodeMirror 的视口更新不会按预期触发，
    量到的 `viewport` 是过期值，结论会变成"滚动同步坏了"的假象。
    要测就用**真实滚轮**：`Input.dispatchMouseEvent` 的 `mouseWheel`
    （`scripts/cdp.mjs wheel <x> <y> <deltaY>`）。
21. **`view.viewportLineBlocks` 是"已渲染"不是"可见"**：
    短文档会被整篇渲染出来，于是它永远是第 1 行。
    取"当前可见的第一行"要用 `view.lineBlockAtHeight(view.scrollDOM.scrollTop)`（§9.3）。
    排查时拿 DOM 真值对照："`.cm-scroller` 里第一个底边还在可视区内的 `.cm-line`"。
22. **属性行的输入框要先 `focus()` 再 `blur()`**：
    React 的 `onBlur` 只在元素**曾经获得过焦点**时才会触发，
    对一个从没被聚焦过的元素调 `blur()` 是个空操作，提交根本不会发生。
23. **markdown-it 的 image 规则会先调 `normalizeLink`**：中文/空格被编码成 `%E7%A4%BA…`，
    我们再编码一次就是**双重编码**（`%25E7…`）→ 图片永远裂。
    正确顺序：**解码 → 解析路径 → 编码一次**。
24. **`javascript%3Aalert(1)` 能绕过 markdown-it 的 `validateLink`**：
    编码后看不到 `javascript:` 就算「安全」。我们解码之后**必须重新校验一次协议**。
25. **Windows 盘符路径 `C:/...` 长得像 URL scheme**（`C:` + 冒号）：
    通用 URL 解析会把它判成外链，从而**绕过库内路径的全部检查**。
    必须先判盘符（`/^[a-zA-Z]:/`）和绝对路径，再判是不是库内相对路径。
26. **Tauri 内置的 `asset:` 协议需要 `http-range` crate**：
    本机离线 cargo 缓存里没有，一加依赖 `cargo build --offline` **直接失败**。
    自己写 `nhasset://` 只要几十行，安全检查还完全在自己手里。
27. **`fetch` 跨源读 `nhasset://` 会被 CORS 挡**（协议没放开 CORS）：
    这是**有意收紧**的默认——`<img src>` 不需要 CORS，图片照样显示；
    但页面里的 JS 不能用 `fetch` 去读库内任意文件。验收脚本因此改用内联 base64 PNG。

---

**文档结束。** 本文档与 `README.md` 描述的是**已实现**的 NoteHub 0.5.0；
未实现的部分集中写在 §15 待决问题与 §11 测试策略的"现状"一栏。
