/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 本文件是**前端访问后端的唯一入口**。
 * 所有 Tauri IPC 调用（`invoke`）都集中在这里；组件（components）和状态仓库（store）
 * 一律调用本文件导出的函数，**不允许**在别处直接写 `invoke('xxx')`。
 *
 * 为什么要这么严格？
 *   1. 命令名和参数名只在**一个地方**出现，后端改名时只需要改这里；
 *   2. 错误处理（后端 reject 的 {kind, detail} → 可读的 Error）只写一次；
 *   3. 初学者读这一个文件就能知道「这个应用到底能做什么」。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - 文件底部的「函数清单」= 前端能用的全部后端能力；
 * - 每个函数上方的注释写着 Rust 侧接收的参数名（camelCase！）；
 * - 想知道 DTO 长什么样 → 看同目录的 `./types.ts`。
 *
 * 用到的后端 API（Tauri Commands）
 * ----------------------------------------------------------------------------
 * open_vault / get_vault_info / get_tree / create_note / create_folder /
 * read_note / save_note / rename_node / move_node / delete_to_trash /
 * list_trash / restore_from_trash / empty_trash / reindex_vault /
 * search / list_tags / nodes_by_tag /
 * toggle_star / list_starred / list_recent / touch_recent /
 * resolve_wikilink / list_note_titles / export_nodes / import_files /
 * save_note_as / get_settings / set_settings / purge_expired_trash
 * 事件：tree-changed（树结构变化广播）
 * ============================================================================
 */

import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  AssetDto,
  ExportFormat,
  ImportReport,
  NodeDto,
  NoteContentDto,
  ReindexReport,
  SearchHitDto,
  SettingsDto,
  TagDto,
  TrashItemDto,
  VaultInfo,
  WikilinkTarget,
} from './types';

/**
 * 后端错误的原始形态。
 *
 * 后端 Rust 的 AppError 用 `#[serde(tag = "kind", content = "detail")]` 序列化，
 * 所以 reject 出来的值形如 `{ kind: "duplicate", detail: "同名节点已存在: 笔记" }`。
 */
export interface BackendErrorPayload {
  /** 错误类别，如 notFound / duplicate / conflict / io … */
  kind: string;
  /** 人类可读的详细描述 */
  detail: string;
}

/**
 * 前端统一的错误类型。
 *
 * 为什么不让后端的原始对象直接冒泡？
 *   - `detail` 字段后端有时会给空（单元变体，例如 CycleDetected 只有 kind）；
 *   - 界面需要的是一句能直接显示给人看的话，而不是 `{kind, detail}` 这种结构体；
 *   - 有了 `kind`，界面将来想做差异化处理（比如 conflict 弹三选一）也有依据。
 */
export class NoteHubError extends Error {
  /** 错误类别，保留原始 kind 便于后续做差异化处理 */
  readonly kind: string;
  /** 详细描述 */
  readonly detail: string;

  constructor(kind: string, detail: string) {
    super(detail.trim() || kind);
    this.name = 'NoteHubError';
    this.kind = kind;
    this.detail = detail;
  }
}

/**
 * 判断一个值是不是「对象」。
 *
 * TypeScript 里 `unknown` 表示「我还没 narrowed 过的任意值」，需要自己收窄。
 * 这里用这个函数做类型守卫（type guard），让编译器知道后面可以安全地读属性。
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * 把后端 reject 的任意值转换成 NoteHubError。
 *
 * 为什么用 `unknown` 而不是 `any`？
 *   `any` 会关闭类型检查，相当于把"这里可能是字符串、可能是对象、可能是 undefined"
 *   这件事完全交给运行时。而 `unknown` 强迫我们**显式处理每一种可能**，
 *   这段代码里的 if 分支就是穷举，处理不到的情况会走最后的兜底。
 */
export function toNoteHubError(raw: unknown): NoteHubError {
  if (isRecord(raw)) {
    const kind = typeof raw.kind === 'string' ? raw.kind : 'unknown';
    const detail = typeof raw.detail === 'string' ? raw.detail : '';
    return new NoteHubError(kind, detail);
  }
  if (typeof raw === 'string') {
    return new NoteHubError('unknown', raw);
  }
  return new NoteHubError('unknown', '与后端通信失败，请重试');
}

/**
 * 所有 IPC 调用的统一包装。
 *
 * 做什么：调用 invoke，把 reject 值统一转成 NoteHubError 抛出去。
 * 为什么：省得每个业务函数都写一遍 try/catch，错误形态也保证一致。
 */
async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (raw) {
    throw toNoteHubError(raw);
  }
}

/* ============================================================================
 *  函数清单（前端能用的全部后端能力）
 * ==========================================================================*/

/**
 * 打开（或创建）一个笔记库。
 *
 * @param path 库根目录的绝对路径（由用户在系统目录选择框里挑的）
 * @returns 库信息
 *
 * 后端签名：open_vault(path: String) -> VaultInfo
 */
export function openVault(path: string): Promise<VaultInfo> {
  return call<VaultInfo>('open_vault', { path });
}

/**
 * 取当前库的信息；没有打开任何库时返回 null。
 *
 * 后端签名：get_vault_info() -> Option<VaultInfo>
 *
 * 用途：应用启动时调用它，如果拿到值说明后端记住了上次打开的库，直接进主界面。
 */
export function getVaultInfo(): Promise<VaultInfo | null> {
  return call<VaultInfo | null>('get_vault_info');
}

/**
 * 取某个父节点下的直接子节点。
 *
 * @param parentUid 父节点 uid；传 null 表示取库根层级
 * @returns 子节点列表（已按后端的排序规则排好序，前端不再二次排序）
 *
 * 后端签名：get_tree(parent_uid: Option<String>) -> Vec<NodeDto>
 *
 * 为什么用懒加载而不是一次拿全树？
 *   设计文档 D3 章节说明：库可能有上万节点，一次性拉全量会让首屏变慢。
 *   所以「展开哪个文件夹才加载哪个文件夹」。
 */
export function getTree(parentUid: string | null): Promise<NodeDto[]> {
  return call<NodeDto[]>('get_tree', { parentUid });
}

/**
 * 在指定文件夹下新建一篇笔记。
 *
 * @param parentUid 所属文件夹的 uid；**null 表示直接建在库根层级**
 * @param title 标题，后端会据此生成文件名（slug）
 *
 * 后端签名：create_note(parent_uid: Option<String>, title: String) -> NodeDto
 */
export function createNote(parentUid: string | null, title: string): Promise<NodeDto> {
  return call<NodeDto>('create_note', { parentUid, title });
}

/**
 * 新建一个文件夹。
 *
 * @param parentUid 父文件夹 uid；null 表示建在库根层级
 * @param title 文件夹名
 *
 * 后端签名：create_folder(parent_uid: Option<String>, title: String) -> NodeDto
 */
export function createFolder(parentUid: string | null, title: string): Promise<NodeDto> {
  return call<NodeDto>('create_folder', { parentUid, title });
}

/**
 * 读取一篇笔记的完整内容。
 *
 * @param uid 笔记 uid
 * @returns 内容（**含 front-matter 原文**）、标题、标签、更新时间
 *
 * 后端签名：read_note(uid: String) -> NoteContentDto
 */
export function readNote(uid: string): Promise<NoteContentDto> {
  return call<NoteContentDto>('read_note', { uid });
}

/**
 * 保存笔记（原子写文件 + 更新索引）。
 *
 * @param uid 笔记 uid
 * @param content **正文**（不含 front-matter）
 * @param title 可选标题；不传 = 沿用文件里原来的标题
 * @param tags 可选标签；不传 = 沿用文件里原来的标签
 * @returns 更新后的节点信息（标题、标签、更新时间可能已经变了）
 *
 * 后端签名：save_note(uid: String, content: String, title: Option<String>, tags: Option<Vec<String>>) -> NodeDto
 *
 * 【为什么只传正文】
 *   front-matter 现在不在编辑器里显示，用户碰不到它。
 *   所以元数据由后端从**磁盘上的原文件**里取——用户的自定义字段原样保留，
 *   应用只接管 id / title / tags / created / updated。
 */
export function saveNote(
  uid: string,
  content: string,
  title?: string,
  tags?: string[],
): Promise<NodeDto> {
  // 显式传 null 而不是 undefined：让"没传"这件事在 IPC 层是明确的，
  // 后端收到 null 就表示"这一项沿用文件里原来的值"。
  return call<NodeDto>('save_note', { uid, content, title: title ?? null, tags: tags ?? null });
}

/**
 * 重命名节点（文件夹或笔记都可以）。
 *
 * @param uid 节点 uid
 * @param title 新标题
 *
 * 后端签名：rename_node(uid: String, title: String) -> NodeDto
 */
export function renameNode(uid: string, title: string): Promise<NodeDto> {
  return call<NodeDto>('rename_node', { uid, title });
}

/**
 * 把节点移到回收站。
 *
 * @param uid 节点 uid
 *
 * 后端签名：delete_to_trash(uid: String) -> ()
 * 注意：后端没有返回值，所以这里声明成 Promise<void>。
 */
export async function deleteToTrash(uid: string): Promise<void> {
  await call<null>('delete_to_trash', { uid });
}

/**
 * 重建索引（扫描整个库，把磁盘与数据库对齐）。
 *
 * 后端签名：reindex_vault() -> ReindexReport
 */
export function reindexVault(): Promise<ReindexReport> {
  return call<ReindexReport>('reindex_vault');
}

/* ============================================================================
 *  搜索与标签
 * ==========================================================================*/

/**
 * 全文搜索（标题 + 正文）。
 *
 * @param query 搜索词（中文也能搜：后端会把中文展开成"单字 + 相邻双字"做短语查询）
 * @param limit 最多返回多少条；不传时后端默认 50
 * @returns 命中列表，按相关度排序
 *
 * 后端签名：search(query: String, limit: Option<i64>) -> Vec<SearchHitDto>
 */
export function search(query: string, limit?: number): Promise<SearchHitDto[]> {
  return call<SearchHitDto[]>('search', { query, limit });
}

/**
 * 列出所有标签及其使用次数。
 *
 * 后端签名：list_tags() -> Vec<TagDto>
 */
export function listTags(): Promise<TagDto[]> {
  return call<TagDto[]>('list_tags');
}

/**
 * 取某个标签下的所有节点（用于"按标签筛选"）。
 *
 * @param tag 标签名
 *
 * 后端签名：nodes_by_tag(tag: String) -> Vec<NodeDto>
 */
export function nodesByTag(tag: string): Promise<NodeDto[]> {
  return call<NodeDto[]>('nodes_by_tag', { tag });
}

/* ============================================================================
 *  回收站
 * ==========================================================================*/

/**
 * 列出回收站内容。
 *
 * 后端签名：list_trash() -> Vec<TrashItemDto>
 */
export function listTrash(): Promise<TrashItemDto[]> {
  return call<TrashItemDto[]>('list_trash');
}

/**
 * 把回收站里的节点还原回原位置。
 *
 * @param uid 节点 uid
 *
 * 后端签名：restore_from_trash(uid: String) -> NodeDto
 */
export function restoreFromTrash(uid: string): Promise<NodeDto> {
  return call<NodeDto>('restore_from_trash', { uid });
}

/* ============================================================================
 *  移动节点（拖拽用）
 * ==========================================================================*/

/**
 * 移动节点：换父目录 / 同级重排。
 *
 * @param uid 要移动的节点 uid
 * @param newParentUid 新的父目录 uid；**null = 移到库根层级**
 * @param index 目标位置（目标父目录下的下标）；不传 = 追加到末尾
 * @returns 移动后的节点信息
 *
 * 后端签名：move_node(uid: String, new_parent_uid: Option<String>, index: Option<i64>) -> NodeDto
 *
 * 【参数语义要点】
 *   - `newParentUid = 某个文件夹 uid` → 移到那个文件夹下面；
 *   - `newParentUid = null`               → **移到库根层级**；
 *   - **同级重排**时要把当前父目录的 uid 显式传进来
 *     （传 null 会被后端理解成"移到库根"，而不是"留在原地"）。
 *
 * 后端会做**防环校验**：把节点拖进它自己的子节点下会返回 kind = "cycleDetected"。
 */
export function moveNode(
  uid: string,
  newParentUid: string | null,
  index?: number,
): Promise<NodeDto> {
  return call<NodeDto>('move_node', { uid, newParentUid, index });
}

/**
 * 清空回收站（**物理删除**，不可恢复）。
 *
 * ⚠️ 这是整个应用里唯一会真正删除用户文件的地方，调用前必须先弹二次确认框。
 *
 * @returns 被删除的条目数
 *
 * 后端签名：empty_trash() -> i64
 */
export function emptyTrash(): Promise<number> {
  return call<number>('empty_trash');
}

/* ============================================================================
 *  书签
 * ==========================================================================*/

/**
 * 切换书签状态（加星 / 取消加星）。
 *
 * @param uid 节点 uid
 * @returns 切换后的节点信息（`isStarred` 是新状态）
 *
 * 后端签名：toggle_star(uid: String) -> NodeDto
 */
export function toggleStar(uid: string): Promise<NodeDto> {
  return call<NodeDto>('toggle_star', { uid });
}

/**
 * 列出所有被收藏的节点。
 *
 * 后端签名：list_starred() -> Vec<NodeDto>
 */
export function listStarred(): Promise<NodeDto[]> {
  return call<NodeDto[]>('list_starred');
}

/* ============================================================================
 *  最近打开
 * ==========================================================================*/

/**
 * 列出最近打开的笔记。
 *
 * @param limit 最多返回多少条；不传时后端默认 20
 *
 * 后端签名：list_recent(limit: Option<i64>) -> Vec<NodeDto>
 */
export function listRecent(limit?: number): Promise<NodeDto[]> {
  return call<NodeDto[]>('list_recent', { limit });
}

/**
 * 记录一次"打开"（供最近列表使用）。
 *
 * @param uid 笔记 uid
 *
 * 后端签名：touch_recent(uid: String) -> ()
 */
export async function touchRecent(uid: string): Promise<void> {
  await call<null>('touch_recent', { uid });
}

/* ============================================================================
 *  双链
 * ==========================================================================*/

/**
 * 解析 `[[标题]]` 指向的笔记。
 *
 * @param title 双链里写的标题
 *
 * 后端签名：resolve_wikilink(title: String) -> WikilinkTarget
 */
export function resolveWikilink(title: string): Promise<WikilinkTarget> {
  return call<WikilinkTarget>('resolve_wikilink', { title });
}

/**
 * 列出所有笔记的标题（uid, title），用于前端维护"标题 → uid"映射表。
 *
 * 【为什么需要它】
 *   渲染 `[[标题]]` 时要判断"目标存不存在"。如果每渲染一个双链就调一次
 *   resolve_wikilink，一篇有 20 个双链的笔记就会发 20 次请求。
 *   所以前端先拉一次全量标题表缓存起来，渲染时只查内存里的表。
 *
 * 后端签名：list_note_titles() -> Vec<(String, String)>
 */
export function listNoteTitles(): Promise<[string, string][]> {
  return call<[string, string][]>('list_note_titles');
}

/* ============================================================================
 *  导入 / 导出
 * ==========================================================================*/

/**
 * 导出节点到指定路径。
 *
 * @param uids 要导出的节点 uid（一个 = 导出那个子树，多个 = 一起打包）
 * @param format 导出格式：md（单篇）/ zip（子树或整库）
 * @param destPath 目标文件路径（由前端用"另存为"对话框拿到）
 * @returns 实际写入的路径
 *
 * 后端签名：export_nodes(uids: Vec<String>, format: ExportFormat, dest_path: String) -> String
 */
export function exportNodes(
  uids: string[],
  format: ExportFormat,
  destPath: string,
): Promise<string> {
  return call<string>('export_nodes', { uids, format, destPath });
}

/**
 * 导入文件（.md 或 .zip）。
 *
 * @param paths 要导入的文件路径列表
 * @param targetUid 导入到哪个文件夹下；**null = 导入到库根**
 *
 * 后端签名：import_files(paths: Vec<String>, target_uid: Option<String>) -> ImportReport
 */
export function importFiles(paths: string[], targetUid: string | null): Promise<ImportReport> {
  return call<ImportReport>('import_files', { paths, targetUid });
}

/**
 * 把指定内容**另存**为一个新文件（不改动原笔记）。
 *
 * 【和 exportNodes 的区别】
 *   `exportNodes` 导出的是**磁盘上**的内容；
 *   这个函数写的是**调用方给的内容**（通常是编辑器里还没保存的那份）。
 *   外部修改冲突时，用户想保住的是后者。
 *
 * @param uid 原笔记的 uid（后端会确认它存在）
 * @param content 要写入的内容
 * @param destPath 目标文件路径（由前端用"另存为"对话框拿到）
 * @returns 实际写入的路径
 *
 * 后端签名：save_note_as(uid: String, content: String, dest_path: String) -> String
 */
export function saveNoteAs(uid: string, content: string, destPath: string): Promise<string> {
  return call<string>('save_note_as', { uid, content, destPath });
}

/* ============================================================================
 *  素材（图片）
 * ==========================================================================*/

/**
 * 把一张图片存进笔记库（笔记旁边的 `assets/` 目录）。
 *
 * @param uid      目标笔记的 uid。图片会放在**它所在目录**下。
 * @param fileName 文件名（后端会清洗 + 去重 + 校验扩展名）
 * @param bytes    图片的字节内容
 * @returns 落盘后的路径信息（`relPath` 可以直接拼成 `![](...)`）
 *
 * 后端签名：save_asset(uid: String, file_name: String, data_base64: String) -> AssetDto
 *
 * 【为什么要 base64】
 *   Tauri 的命令参数默认走 JSON，而 JSON 只能装文本。
 *   所以图片的字节要先编码成 base64（一种"用文本表示字节"的编码），
 *   后端再解码。代价是体积涨约 1/3，对本地 IPC 来说可以接受。
 */
export function saveAsset(uid: string, fileName: string, bytes: Uint8Array): Promise<AssetDto> {
  // 分块转换，避免超大数组调用 apply 时爆栈
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  const dataBase64 = btoa(binary);
  return call<AssetDto>('save_asset', { uid, fileName, dataBase64 });
}

/* ============================================================================
 *  应用设置
 * ==========================================================================*/

/**
 * 读取当前的应用设置。
 *
 * 后端签名：get_settings() -> SettingsDto
 */
export function getSettings(): Promise<SettingsDto> {
  return call<SettingsDto>('get_settings');
}

/**
 * 修改应用设置（并立即落盘）。
 *
 * @param trashRetentionDays 回收站保留天数；不传 = 不改这一项。0 = 永不自动清理
 * @param writeBackIds 是否回写 UUID；不传 = 不改这一项
 *
 * 后端签名：set_settings(trash_retention_days: Option<u32>, write_back_ids: Option<bool>) -> SettingsDto
 *
 * 【为什么参数是可选的】
 *   这样"只改一项"不会把另一项意外清成默认值。
 */
export function setSettings(
  trashRetentionDays?: number,
  writeBackIds?: boolean,
): Promise<SettingsDto> {
  return call<SettingsDto>('set_settings', { trashRetentionDays, writeBackIds });
}

/**
 * 立刻清理超过保留期的回收站条目。
 *
 * @returns 被删除的条目数
 *
 * 后端签名：purge_expired_trash() -> i64
 */
export function purgeExpiredTrash(): Promise<number> {
  return call<number>('purge_expired_trash');
}

/* ============================================================================
 *  事件订阅
 * ==========================================================================*/

/**
 * 从事件载荷里取出变化过的 uid 列表。
 *
 * 为什么要写得这么"防御性"？
 *   DESIGN.md §8.4 里事件载荷写的是 `{ changedUids: [...] }`，
 *   而本次实现约定用的是 `{ uids: [...] }`。
 *   两个字段名都试一下，哪个有就用哪个——这样无论后端最终用哪个名字，前端都能工作，
 *   不会因为字段名对不上而出现"事件收到了但界面不刷新"的幽灵 bug。
 */
export function extractChangedUids(payload: unknown): string[] {
  if (!isRecord(payload)) {
    return [];
  }
  const raw = payload.uids ?? payload.changedUids;
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter((item): item is string => typeof item === 'string');
}

/**
 * 订阅后端的 `vault-opened` 事件（打开或切换笔记库）。
 *
 * 【为什么需要它】
 *   应用可以用命令行参数启动并直接打开某个库，后端是**异步**开库的。
 *   而前端的启动流程是"查一次当前库"——如果查询发生在开库完成之前，
 *   就会拿到 null，误以为"没有库"，于是停在欢迎页，再也没人告诉它"库其实开了"。
 *
 *   【正确的用法】**先订阅，再查询**。
 *   - 先订阅：库是后开的 → 事件一定会到；
 *   - 后查询：库早就开好了 → 查询直接拿到信息（此时事件已经发过了，
 *     但因为状态已经写进去了，查询照样拿得到）。
 *   两种情况都覆盖，就不会有"两边抢跑"的空窗期。
 *
 * @param handler 回调，参数是刚打开的库信息
 * @returns 取消订阅的函数（组件卸载时必须调用）
 *
 * 后端事件：vault-opened，载荷 VaultInfo
 */
export async function onVaultOpened(
  handler: (info: VaultInfo) => void,
): Promise<UnlistenFn> {
  return listen<VaultInfo>('vault-opened', (event) => {
    handler(event.payload);
  });
}

/**
 * 订阅后端的 `tree-changed` 事件。
 *
 * @param handler 回调，参数是发生变化的 uid 列表（空数组 = 整体变化）
 * @returns 取消订阅的函数（组件卸载时必须调用，否则监听会一直累积）
 *
 * 后端事件：tree-changed，载荷 { uids: string[] }
 */
export async function onTreeChanged(handler: (uids: string[]) => void): Promise<UnlistenFn> {
  return listen<unknown>('tree-changed', (event) => {
    handler(extractChangedUids(event.payload));
  });
}
