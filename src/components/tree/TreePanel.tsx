/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 左栏：目录树面板。包含工具条（新建笔记 / 新建文件夹）、标签筛选条和树本体。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - 「新建」用行内输入框（InlineInput）实现，不用被禁用的原生 prompt()；
 * - 新建笔记放在哪里：
 *     · 选中的是文件夹 → 新建到它里面；
 *     · 选中的是笔记   → 新建到它所在的文件夹里；
 *     · 什么都没选     → 新建到库根层级（后端 create_note 的 parentUid 允许 null）。
 * - 标签筛选：点标签 chip 会切换到"筛选模式"，此时列表变成平铺的节点列表，
 *   并且顶部会出现"正在按标签筛选 + 清除筛选"的提示条。
 * - 拖放：把节点拖到文件夹上 = 移进去；拖到某行的上/下半部分 = 插到它前面/后面；
 *   拖到树的空白处 = 移到库根层级。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * get_tree(parentUid) —— 取子节点
 * create_note(parentUid, title) / create_folder(parentUid, title) —— 新建
 * list_tags() / nodes_by_tag(tag) —— 标签筛选
 * move_node(uid, newParentUid, index) —— 拖拽移动（由 treeStore 调用）
 * ============================================================================
 */

import { useState, type DragEvent } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { FilePlus2, FileText, Folder, FolderPlus } from 'lucide-react';
import type { NodeDto } from '../../api/types';
import * as api from '../../api/client';
import { useDragStore } from '../../store/dragStore';
import { useEditorStore } from '../../store/editorStore';
import { useTagStore } from '../../store/tagStore';
import { useTreeStore, ROOT_KEY } from '../../store/treeStore';
import { useUiStore } from '../../store/uiStore';
import { InlineInput } from '../common/InlineInput';
import { RecentSection } from './RecentSection';
import { TreeNode } from './TreeNode';

/** 正在等待用户输入标题的新建动作 */
interface PendingCreate {
  kind: 'note' | 'folder';
  /** 父文件夹 uid；null = 库根层级 */
  parentUid: string | null;
  /** 父目录的名字（显示在输入框上方，让用户知道会建在哪里） */
  parentLabel: string;
}

export function TreePanel() {
  // 处于"等待输入标题"的状态；null 表示当前没有新建动作
  const [pending, setPending] = useState<PendingCreate | null>(null);

  const rootNodes = useTreeStore(
    useShallow((state) =>
      (state.childIds[ROOT_KEY] ?? [])
        .map((id) => state.nodes[id])
        .filter((item): item is NodeDto => item !== undefined),
    ),
  );
  const selectedUid = useTreeStore((state) => state.selectedUid);
  const nodes = useTreeStore((state) => state.nodes);
  const expanded = useTreeStore((state) => state.expanded);
  const toggleFolder = useTreeStore((state) => state.toggleFolder);
  const upsertNode = useTreeStore((state) => state.upsertNode);
  const moveNode = useTreeStore((state) => state.moveNode);
  const pushToast = useUiStore((state) => state.pushToast);

  // 标签筛选相关
  const tags = useTagStore((state) => state.tags);
  const activeTag = useTagStore((state) => state.activeTag);
  const filteredNodes = useTagStore((state) => state.filteredNodes);
  const isTagLoading = useTagStore((state) => state.isLoading);
  const selectTag = useTagStore((state) => state.selectTag);

  // 打开笔记（筛选出来的节点也要能点开）
  const openNote = useEditorStore((state) => state.openNote);

  // 拖拽相关
  const draggingUid = useDragStore((state) => state.draggingUid);
  const dropTarget = useDragStore((state) => state.dropTarget);
  const setDropTarget = useDragStore((state) => state.setDropTarget);
  const clearDrag = useDragStore((state) => state.clear);

  /**
   * 计算「新建物应该放在哪里」。
   *
   * 规则见文件头注释。这里返回 null 表示"放在库根"。
   */
  const resolveTarget = (): { parentUid: string | null; label: string } => {
    const selected = selectedUid ? nodes[selectedUid] : undefined;
    if (!selected) {
      return { parentUid: null, label: '库根' };
    }
    if (selected.kind === 0) {
      // 选中的是文件夹 → 就建在它里面
      return { parentUid: selected.uid, label: selected.title || selected.slug };
    }
    // 选中的是笔记 → 建在它所在的文件夹里（笔记的 parentUid 就是那个文件夹）
    const parent = selected.parentUid ? nodes[selected.parentUid] : undefined;
    return {
      parentUid: selected.parentUid,
      label: parent ? parent.title || parent.slug : '库根',
    };
  };

  const target = resolveTarget();

  /** 提交新建 */
  const handleCreate = async (title: string) => {
    if (!pending) {
      return;
    }
    const { kind, parentUid } = pending;
    setPending(null);
    try {
      if (kind === 'note') {
        // parentUid 为 null = 建在库根层级（后端 create_note 允许 null）
        const node = await api.createNote(parentUid, title);
        upsertNode(node);
        // 把父文件夹展开，否则新节点建了但看不见
        if (parentUid) {
          await expandIfNeeded(parentUid);
        }
      } else {
        const node = await api.createFolder(parentUid, title);
        upsertNode(node);
        if (parentUid) {
          await expandIfNeeded(parentUid);
        }
      }
    } catch (error) {
      pushToast(error instanceof Error ? error.message : '创建失败', 'error');
    }
  };

  /** 折叠的文件夹先展开，否则新建出来的节点看不见 */
  const expandIfNeeded = async (uid: string) => {
    if (!expanded.has(uid)) {
      await toggleFolder(uid);
    }
  };

  /* ------------------------------------------------------------------
   *  拖到树的空白处 = 移到库根层级
   * ----------------------------------------------------------------*/

  /** 拖着节点经过树的空白区域 */
  const handleRootDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!draggingUid) {
      return;
    }
    // allowDrop 必须为 true，否则 drop 事件不会触发
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    // uid = null 表示"库根"这个放置目标
    setDropTarget({ uid: null, position: 'inside' });
  };

  /** 在树的空白区域放下 */
  const handleRootDrop = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    const dragged = draggingUid;
    clearDrag();

    if (!dragged) {
      return;
    }
    // null = 移到库根层级（后端语义：new_parent_uid = None 就是"移到库根"）
    await moveNode(dragged, null);
  };

  return (
    <aside className="tree-panel">
      <div className="tree-panel__toolbar">
        <button
          type="button"
          className="tree-panel__button"
          title={`在「${target.label}」中新建笔记`}
          onClick={() => setPending({ kind: 'note', parentUid: target.parentUid, parentLabel: target.label })}
        >
          <FilePlus2 size={15} aria-hidden="true" />
          新建笔记
        </button>
        <button
          type="button"
          className="tree-panel__button"
          title={`在「${target.label}」中新建文件夹`}
          onClick={() => setPending({ kind: 'folder', parentUid: target.parentUid, parentLabel: target.label })}
        >
          <FolderPlus size={15} aria-hidden="true" />
          新建文件夹
        </button>
      </div>

      {/* 标签筛选条：没有标签时整排都不显示 */}
      {tags.length > 0 && (
        <div className="tag-filter">
          {tags.map((tag) => (
            <button
              key={tag.name}
              type="button"
              className={`tag-filter__chip${activeTag === tag.name ? ' is-active' : ''}`}
              title={`按标签「${tag.name}」筛选（${tag.count} 篇）`}
              onClick={() => {
                // 再点一次同一个标签 = 取消筛选
                void selectTag(activeTag === tag.name ? null : tag.name);
              }}
            >
              {tag.name}
              <span className="tag-filter__count">{tag.count}</span>
            </button>
          ))}
        </div>
      )}

      {/* 筛选模式提示条 */}
      {activeTag && (
        <div className="tree-panel__filter-bar">
          <span className="tree-panel__filter-text">
            正在按标签「{activeTag}」筛选
            {isTagLoading ? '…' : `（${filteredNodes.length} 篇）`}
          </span>
          <button
            type="button"
            className="tree-panel__filter-clear"
            onClick={() => void selectTag(null)}
          >
            清除筛选
          </button>
        </div>
      )}

      {pending && (
        <div className="tree-panel__create">
          <span className="tree-panel__create-label">
            {pending.kind === 'note' ? '新建笔记' : '新建文件夹'}于「{pending.parentLabel}」
          </span>
          <InlineInput
            placeholder={pending.kind === 'note' ? '笔记标题' : '文件夹名'}
            onCommit={(value) => void handleCreate(value)}
            onCancel={() => setPending(null)}
          />
        </div>
      )}

      {/* 最近打开分区（可折叠） */}
      <RecentSection />

      <div
        className={`tree-panel__body${
          dropTarget && dropTarget.uid === null ? ' tree-panel__body--drop-root' : ''
        }`}
        onDragOver={handleRootDragOver}
        onDrop={(event) => void handleRootDrop(event)}
      >
        {/* 筛选模式下显示的是平铺列表，不是树 */}
        {activeTag ? (
          filteredNodes.length === 0 ? (
            <p className="tree-panel__empty">没有带这个标签的笔记。</p>
          ) : (
            filteredNodes.map((node) => (
              <div
                key={node.uid}
                className="tree-row tree-row--flat"
                onClick={() => void openNote(node.uid)}
                title={node.relPath}
              >
                <span className="tree-row__chevron" />
                <span className="tree-row__icon">
                  {node.kind === 0 ? (
                    <Folder size={15} aria-hidden="true" />
                  ) : (
                    <FileText size={15} aria-hidden="true" />
                  )}
                </span>
                <span className="tree-row__title">{node.title || node.slug || '(未命名)'}</span>
                <span className="tree-row__tags">
                  {node.tags.slice(0, 3).map((tag) => (
                    <span key={tag} className="tag-chip">
                      {tag}
                    </span>
                  ))}
                </span>
              </div>
            ))
          )
        ) : rootNodes.length === 0 ? (
          <p className="tree-panel__empty">
            这个库还是空的。
            <br />
            点上面的「新建文件夹」开始吧。
          </p>
        ) : (
          rootNodes.map((node) => <TreeNode key={node.uid} node={node} depth={0} />)
        )}
      </div>
    </aside>
  );
}
