/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 命令注册表：命令面板能执行的所有动作。
 *
 * 【为什么是"函数"而不是"常量数组"】
 *   有些命令的**可用性**取决于当前状态（比如"收藏当前笔记"要求已经打开了一篇笔记），
 *   有些命令的**行为**取决于当前选中项（比如"新建笔记"要建到哪里）。
 *   如果注册表是一个写死的常量数组，这些信息在模块加载时就固化了，
 *   打开面板时会拿到过期的状态。
 *   所以这里做成 `buildCommands()`：**每次打开面板时现算一遍**。
 *
 * 【命令的分类】
 *   笔记 / 视图 / 检索 / 文件 / 工具
 *   分类会显示在每条命令的右边，帮助用户扫一眼就知道这是哪一类动作。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * create_note / create_folder —— 新建
 * toggle_star —— 收藏
 * reindex_vault —— 重建索引
 * list_note_titles —— 列出全部笔记标题（面板里搜笔记用）
 * ============================================================================
 */

import * as api from '../api/client';
import { useEditorStore } from '../store/editorStore';
import { useTagStore } from '../store/tagStore';
import { useTreeStore } from '../store/treeStore';
import { useUiStore } from '../store/uiStore';
import { resolveCreateTarget } from './createTarget';

/** 需要用户先输入标题的命令 */
export interface CommandPrompt {
  /** 输入框里的提示文字 */
  placeholder: string;
  /** 确认按钮上的字 */
  confirmLabel: string;
}

/** 一条命令 */
export interface Command {
  /** 唯一 id */
  id: string;
  /** 显示在列表里的名字 */
  title: string;
  /** 分类（显示在右边） */
  category: string;
  /** 额外的搜索关键词（用户可能记不住显示名） */
  keywords?: string;
  /** 快捷键提示，比如 "Ctrl+S" */
  shortcut?: string;
  /** 有这个字段的命令会先问用户要一个标题 */
  prompt?: CommandPrompt;
  /** 执行。带 prompt 的命令会收到用户输入的标题 */
  run: (input?: string) => void | Promise<void>;
}

/**
 * 列出当前可用的命令。
 *
 * @returns 命令数组（每次调用都重新计算，所以状态是最新的）
 */
export function buildCommands(): Command[] {
  const ui = useUiStore.getState();
  const tree = useTreeStore.getState();
  const editor = useEditorStore.getState();
  const tags = useTagStore.getState();

  const hasNote = editor.uid !== null;
  const hasVault = ui.vaultInfo !== null;

  /** 新建笔记 / 文件夹的公共部分 */
  const createTarget = resolveCreateTarget(tree.nodes, tree.selectedUid);

  /** 新建完成后：刷新树、展开父目录、打开它 */
  const afterCreate = async (uid: string, parentUid: string | null) => {
    await tree.refreshExpanded();
    if (parentUid && !tree.expanded.has(parentUid)) {
      await tree.toggleFolder(parentUid);
    }
    await editor.openNote(uid);
  };

  const commands: Command[] = [];

  if (hasVault) {
    commands.push(
      {
        id: 'note.create',
        title: '新建笔记',
        category: '笔记',
        keywords: 'new create note 新建 创建 笔记',
        prompt: { placeholder: `在「${createTarget.label}」中新建笔记`, confirmLabel: '创建' },
        run: async (title) => {
          if (!title?.trim()) {
            return;
          }
          const node = await api.createNote(createTarget.parentUid, title.trim());
          tree.upsertNode(node);
          await afterCreate(node.uid, createTarget.parentUid);
        },
      },
      {
        id: 'folder.create',
        title: '新建文件夹',
        category: '笔记',
        keywords: 'new create folder 新建 创建 文件夹',
        prompt: { placeholder: `在「${createTarget.label}」中新建文件夹`, confirmLabel: '创建' },
        run: async (title) => {
          if (!title?.trim()) {
            return;
          }
          const node = await api.createFolder(createTarget.parentUid, title.trim());
          tree.upsertNode(node);
          await tree.refreshExpanded();
          if (createTarget.parentUid && !tree.expanded.has(createTarget.parentUid)) {
            await tree.toggleFolder(createTarget.parentUid);
          }
          ui.pushToast(`已创建文件夹「${node.title}」`, 'success');
        },
      },
      {
        id: 'note.save',
        title: '保存当前笔记',
        category: '笔记',
        keywords: 'save 保存',
        shortcut: 'Ctrl+S',
        run: async () => {
          await editor.save();
        },
      },
    );

    if (hasNote) {
      commands.push({
        id: 'note.toggleStar',
        title: '收藏 / 取消收藏当前笔记',
        category: '笔记',
        keywords: 'star bookmark 收藏 书签',
        run: async () => {
          const uid = useEditorStore.getState().uid;
          if (!uid) {
            return;
          }
          const node = await api.toggleStar(uid);
          tree.upsertNode(node);
          ui.pushToast(node.isStarred ? '已收藏' : '已取消收藏', 'success');
        },
      });
    }

    commands.push(
      {
        id: 'view.edit',
        title: '切换到编辑模式',
        category: '视图',
        keywords: 'view edit 编辑',
        run: () => ui.setViewMode('edit'),
      },
      {
        id: 'view.split',
        title: '切换到分屏模式',
        category: '视图',
        keywords: 'view split 分屏',
        run: () => ui.setViewMode('split'),
      },
      {
        id: 'view.preview',
        title: '切换到预览模式',
        category: '视图',
        keywords: 'view preview 预览',
        run: () => ui.setViewMode('preview'),
      },
      {
        id: 'view.cycle',
        title: '循环切换视图模式',
        category: '视图',
        keywords: 'cycle 循环 切换',
        shortcut: 'Ctrl+\\',
        run: () => ui.cycleViewMode(),
      },
      {
        id: 'search.open',
        title: '打开全文搜索',
        category: '检索',
        keywords: 'search find 搜索 查找',
        shortcut: 'Ctrl+F',
        run: () => ui.setSearchOpen(true),
      },
      {
        id: 'star.open',
        title: '打开书签面板',
        category: '检索',
        keywords: 'star bookmark 书签 收藏',
        run: () => ui.setStarredOpen(true),
      },
      {
        id: 'trash.open',
        title: '打开回收站',
        category: '文件',
        keywords: 'trash bin 回收站 删除',
        run: () => ui.setTrashOpen(true),
      },
      {
        id: 'backup.open',
        title: '打开导入 / 导出',
        category: '文件',
        keywords: 'import export 导入 导出 备份',
        run: () => ui.setBackupOpen(true),
      },
      {
        id: 'settings.open',
        title: '打开设置',
        category: '工具',
        keywords: 'settings preferences 设置 偏好 回收站 保留期',
        run: () => ui.setSettingsOpen(true),
      },
      {
        id: 'vault.reindex',
        title: '重建索引',
        category: '工具',
        keywords: 'reindex index rebuild 重建 索引',
        run: async () => {
          const report = await api.reindexVault();
          ui.pushToast(
            `索引已重建：扫描 ${report.scanned} 个文件，新增 ${report.added}，更新 ${report.updated}，移除 ${report.removed}，耗时 ${report.durationMs} ms`,
            'success',
          );
          const info = await api.getVaultInfo();
          ui.setVaultInfo(info);
          await tree.refreshExpanded();
        },
      },
    );

    // 有标签时才提供"按标签筛选"命令——没有标签的话这条命令没意义
    for (const tag of tags.tags) {
      commands.push({
        id: `tag.filter.${tag.name}`,
        title: `按标签筛选：${tag.name}`,
        category: '检索',
        keywords: `tag filter 标签 筛选 ${tag.name}`,
        run: async () => {
          await tags.selectTag(tag.name);
          ui.setSearchOpen(false);
        },
      });
    }
  }

  return commands;
}

/**
 * 命令面板里"跳转到笔记"用的候选。
 *
 * 【为什么单独一个函数】
 *   命令是"动作"，笔记是"目标"，两者在面板里显示的样子不一样
 *   （笔记要显示标题，命令要显示分类）。
 *   但它们共用一套模糊搜索，所以把"拿候选"这件事单独抽出来。
 *
 * @param query 用户的查询词
 * @returns 匹配的笔记（uid + 标题）
 */
export async function searchNotes(
  query: string,
  limit = 30,
): Promise<Array<{ uid: string; title: string }>> {
  const pairs = await api.listNoteTitles();
  const notes = pairs.map(([uid, title]) => ({ uid, title }));
  if (!query.trim()) {
    return notes.slice(0, limit);
  }
  // 这里先不过滤，面板那边会用统一的 fuzzySearch 排序
  return notes.slice(0, 500);
}
