/**
 * 与后端（Rust）DTO 一一对应的 TypeScript 类型。
 *
 * 在架构中的位置
 * ---------------------------------------------------------------------------
 * 后端在 `src-tauri/src/models/dto.rs` 里定义 DTO，并用 `#[serde(rename_all = "camelCase")]`
 * 序列化，所以**发给后端的字段名是 camelCase**（如 `parentUid`），而不是 Rust 的 snake_case。
 * 本文件里的类型就是那些 DTO 的"镜像"，字段名必须与后端**一模一样**，
 * 否则 Rust 那边反序列化会直接拿到默认值（Option 变 None、String 变空串），
 * 表现出来的现象是"接口不报错但数据全空"，非常难查。
 *
 * 初学者先看这里
 * ---------------------------------------------------------------------------
 * - 想知道「一个笔记节点有哪些字段」→ 看 NodeDto；
 * - 想知道「时间字段是什么单位」→ 注意 createdAt / updatedAt 是 **Unix 毫秒**（不是秒！）；
 * - 想知道「kind 0 和 1 分别代表什么」→ 看 NodeKind 的注释。
 */

/**
 * 节点类型。
 *
 * 为什么用 `0 | 1` 而不是字符串？
 * 因为后端 Rust 那边用的是 `u8`（见 DESIGN.md §8.2 的 `pub kind: u8`），
 * 直接用数字可以让前端不做任何转换，少一层出错的地方。
 * 如果后端改成字符串，这里也要同步改（两端必须一致）。
 */
export type NodeKind = 0 | 1;

/** 0 = 文件夹，1 = 笔记 */
export const NODE_KIND_FOLDER: NodeKind = 0;
/** 0 = 文件夹，1 = 笔记 */
export const NODE_KIND_NOTE: NodeKind = 1;

/**
 * 树上的一个节点（文件夹或笔记）。
 *
 * 注意 `uid` 是 UUID v7，设计文档 D2 章节解释了为什么用稳定 UUID 而不是路径：
 * 用户重命名文件夹后路径会变，用路径当主键会让书签、双链、最近打开全部失效。
 * 所以前端**一律用 uid 寻址**，`relPath` 只用来给人看。
 */
export interface NodeDto {
  /** 节点唯一标识（UUID v7），跨重命名 / 跨移动保持不变 */
  uid: string;
  /** 父节点 uid；null 表示它位于库根层级 */
  parentUid: string | null;
  /** 0 = 文件夹，1 = 笔记 */
  kind: NodeKind;
  /** 显示标题（笔记通常来自 front-matter 的 title 字段） */
  title: string;
  /** 文件名主干，不含扩展名 */
  slug: string;
  /** 相对库根的路径，正斜杠分隔，例如 "工作/周报.md" */
  relPath: string;
  /** 标签数组，笔记才有意义 */
  tags: string[];
  /** 是否被收藏（书签） */
  isStarred: boolean;
  /** 进入回收站的时间（Unix 毫秒）；null 表示不在回收站 */
  trashedAt: number | null;
  /** 创建时间（Unix 毫秒） */
  createdAt: number;
  /** 最后修改时间（Unix 毫秒） */
  updatedAt: number;
  /** 直接子节点数量，用来决定是否显示展开箭头 */
  childCount: number;
  /** 正文字数，用于列表摘要 */
  bodyLen: number;
}

/**
 * 一篇笔记的完整内容。
 *
 * 重点：`content` 是**文件原文，包含 front-matter**。
 * 预览区需要把它开头的 `---...---` 剥掉再渲染（见 components/preview/frontMatter.ts），
 * 但编辑器必须显示原文——因为 front-matter 里的 id / tags 是用户的真实数据，
 * 前端不应该偷偷藏起来。
 */
export interface NoteContentDto {
  /** 笔记 uid */
  uid: string;
  /** 文件完整原文（含 front-matter） */
  content: string;
  /** 标题（后端已按 front-matter → 首个一级标题 → 文件名 的顺序做过回退） */
  title: string;
  /** 标签数组 */
  tags: string[];
  /** 最后修改时间（Unix 毫秒） */
  updatedAt: number;
  /**
   * 笔记相对**库根**的路径，例如 "工作/周报.md"。
   *
   * 预览区要用它把 Markdown 里的相对图片路径（`assets/x.png`）
   * 解析成"库里的哪个文件"。
   */
  relPath: string;
}

/** 一张存进笔记库的素材（图片）。 */
export interface AssetDto {
  /** 落盘后的文件名（已清洗、已去重），例如 "图 1.png" */
  fileName: string;
  /** 相对**这篇笔记所在目录**的路径，例如 "assets/图 1.png" */
  relPath: string;
  /** 相对**库根**的路径，例如 "工作/assets/图 1.png" */
  vaultRelPath: string;
  /** 字节数 */
  size: number;
  /** MIME 类型，例如 "image/png" */
  mime: string;
}

/** 笔记库（Vault）的基本信息 */
export interface VaultInfo {
  /** 库根目录的绝对路径 */
  path: string;
  /** 库名（一般就是目录名） */
  name: string;
  /** 库里的节点总数 */
  nodeCount: number;
  /** 笔记数量（不含文件夹） */
  noteCount: number;
  /** 索引建立时间（Unix 毫秒） */
  indexedAt: number;
}

/** 重建索引的结果报告，用于给用户一个"到底干了什么"的反馈 */
export interface ReindexReport {
  /** 扫描到的文件数 */
  scanned: number;
  /** 新增进索引的节点数 */
  added: number;
  /** 索引中内容有变化的节点数 */
  updated: number;
  /** 从索引中移除的节点数（文件被删了） */
  removed: number;
  /** 耗时（毫秒） */
  durationMs: number;
}

/** `tree-changed` 事件的载荷：发生变化的节点 uid 列表 */
export interface TreeChangedPayload {
  /**
   * 变化的节点 uid。
   * 空数组表示"整棵树都可能变了"（例如重建索引），前端直接全量刷新即可。
   */
  uids: string[];
}

/**
 * 全文搜索命中项。
 *
 * 注意 `snippet` 是**带 HTML 标签的片段**：后端用 SQLite 的 `snippet()` 函数生成，
 * 命中的部分被 `<mark>` 包起来，其余是用户笔记里的原始文本。
 * 因为原始文本没有转义，所以**绝对不能**直接 `dangerouslySetInnerHTML` 注入，
 * 必须先把 `<`、`>`、`&` 转义（见 components/search/snippet.ts）。
 */
export interface SearchHitDto {
  /** 命中的笔记 uid */
  uid: string;
  /** 笔记标题 */
  title: string;
  /** 笔记的相对路径 */
  relPath: string;
  /** 带 `<mark>` 标记的命中片段（HTML 片段，注入页面前必须转义） */
  snippet: string;
  /** 相关度分数（bm25 分数，越小越相关） */
  score: number;
}

/** 一个标签及其使用次数 */
export interface TagDto {
  /** 标签名（后端已归一化：去首尾空格 + 小写） */
  name: string;
  /** 有多少篇笔记用了这个标签 */
  count: number;
}

/** 回收站里的一条记录 */
export interface TrashItemDto {
  /** 节点 uid（还原时用它） */
  uid: string;
  /** 标题 */
  title: string;
  /** 0 = 文件夹，1 = 笔记 */
  kind: 0 | 1;
  /** 删除前的相对路径（还原时放回原处） */
  origRelPath: string;
  /** 删除时间（Unix 毫秒） */
  trashedAt: number;
}

/**
 * 双链解析结果。
 *
 * 前端渲染 `[[标题]]` 时用它判断这个链接是否指向真实存在的笔记。
 */
export interface WikilinkTarget {
  /** 目标笔记的 uid；目标不存在时为 null */
  uid: string | null;
  /** 库里真实的标题（用户写的大小写可能不一样） */
  title: string;
  /** 目标是否存在 */
  exists: boolean;
  /** 是否有多个同名候选（有歧义时后端会指向最近更新的那个） */
  ambiguous: boolean;
}

/**
 * 导出格式。
 *
 * 与后端 Rust 的 `ExportFormat` 枚举一一对应（serde 用 camelCase 序列化）：
 * `Md` → "md"，`Zip` → "zip"。
 */
export type ExportFormat = 'md' | 'zip';

/** 应用设置 */
export interface SettingsDto {
  /** 是否把 UUID 回写进用户文件（关掉后外部新建的文件只能用路径标识） */
  writeBackIds: boolean;
  /** 回收站保留天数；0 = 永不自动清理 */
  trashRetentionDays: number;
}

/** 导入结果报告 */
export interface ImportReport {
  /** 成功导入的条目数 */
  imported: number;
  /** 因为 id 冲突而被重新分配 id 的条目数 */
  renamed: number;
  /** 跳过的条目数（不支持的格式等） */
  skipped: number;
  /** 错误信息列表 */
  errors: string[];
}
