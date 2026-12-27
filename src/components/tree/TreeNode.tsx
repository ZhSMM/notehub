/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 目录树里的**一个节点**（文件夹或笔记）。它会递归渲染自己的子节点，
 * 所以整个左栏的树形结构是由这个组件自我嵌套出来的。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - 文件夹：点击展开/折叠（懒加载子节点）；笔记：点击打开（读内容进编辑器）
 * - 悬停时出现两个小按钮：重命名（铅笔）、移到回收站（垃圾桶）
 * - 重命名用的是行内输入框，不是 prompt()
 * - 整行可以**拖动**：拖到别的文件夹上 = 移进去；拖到某行的上半/下半部分 = 插到它前面/后面
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * get_tree(parentUid) —— 展开文件夹时懒加载子节点
 * read_note(uid) —— 打开笔记
 * rename_node(uid, title) —— 重命名
 * delete_to_trash(uid) —— 移到回收站
 * move_node(uid, newParentUid, index) —— 拖拽移动（由 treeStore 调用）
 * ============================================================================
 */

import { useState, type DragEvent } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { ChevronDown, ChevronRight, FileText, Folder, FolderOpen, Pencil, Star, Trash2 } from 'lucide-react';
import { NODE_KIND_FOLDER, type NodeDto } from '../../api/types';
import * as api from '../../api/client';
import { useDragStore, type DropPosition } from '../../store/dragStore';
import { useEditorStore } from '../../store/editorStore';
import { useTreeStore, ROOT_KEY } from '../../store/treeStore';
import { useUiStore } from '../../store/uiStore';
import { InlineInput } from '../common/InlineInput';

/**
 * 根据鼠标在行内的位置，判断"放在这个节点的哪里"。
 *
 * - 文件夹：上 1/4 = 插到它前面，中间 1/2 = 放进它里面，下 1/4 = 插到它后面
 * - 笔记：上半 = 插到它前面，下半 = 插到它后面（笔记不能有子节点）
 */
function computeDropPosition(event: DragEvent<HTMLElement>, isFolder: boolean): DropPosition {
  const rect = event.currentTarget.getBoundingClientRect();
  const ratio = (event.clientY - rect.top) / rect.height;

  if (isFolder) {
    if (ratio < 0.25) {
      return 'before';
    }
    if (ratio > 0.75) {
      return 'after';
    }
    return 'inside';
  }
  return ratio < 0.5 ? 'before' : 'after';
}

export interface TreeNodeProps {
  /** 当前节点的数据 */
  node: NodeDto;
  /** 层级深度（根是 0），用来缩进 */
  depth: number;
}

export function TreeNode({ node, depth }: TreeNodeProps) {
  const [isRenaming, setIsRenaming] = useState(false);

  const expanded = useTreeStore((state) => state.expanded.has(node.uid));
  const loading = useTreeStore((state) => state.loadingUids.has(node.uid));
  const selectedUid = useTreeStore((state) => state.selectedUid);
  const toggleFolder = useTreeStore((state) => state.toggleFolder);
  const upsertNode = useTreeStore((state) => state.upsertNode);
  const removeNode = useTreeStore((state) => state.removeNode);
  const openNote = useEditorStore((state) => state.openNote);
  const closeNote = useEditorStore((state) => state.closeNote);
  const isAncestor = useTreeStore((state) => state.isAncestor);
  const moveNode = useTreeStore((state) => state.moveNode);
  const pushToast = useUiStore((state) => state.pushToast);

  // 拖拽相关状态
  const draggingUid = useDragStore((state) => state.draggingUid);
  const dropTarget = useDragStore((state) => state.dropTarget);
  const setDragging = useDragStore((state) => state.setDragging);
  const setDropTarget = useDragStore((state) => state.setDropTarget);
  const clearDrag = useDragStore((state) => state.clear);

  /**
   * 子节点列表。
   *
   * 为什么用 useShallow 包一层？
   *   selector 里每次都会 new 一个新数组。zustand v5 底层用的是 useSyncExternalStore，
   *   如果 selector 每次都返回**新的引用**，React 会认为"状态一直在变"，
   *   从而进入无限重渲染。useShallow 会做一次浅比较：内容一样就返回上一次的数组引用，
   *   既能正常更新，又不会死循环。
   */
  const children = useTreeStore(
    useShallow((state) => {
      const ids = state.childIds[node.uid];
      if (!ids) {
        return [] as NodeDto[];
      }
      return ids
        .map((id) => state.nodes[id])
        .filter((item): item is NodeDto => item !== undefined);
    }),
  );

  const isFolder = node.kind === NODE_KIND_FOLDER;
  const isSelected = selectedUid === node.uid;

  /** 点击节点：文件夹展开/折叠，笔记打开 */
  const handleClick = () => {
    if (isFolder) {
      void toggleFolder(node.uid);
    } else {
      void openNote(node.uid);
    }
  };

  /** 提交重命名 */
  const handleRename = async (title: string) => {
    setIsRenaming(false);
    if (title === node.title) {
      return;
    }
    try {
      const updated = await api.renameNode(node.uid, title);
      // 后端返回最新的节点（标题、slug、路径都变了），用它更新缓存
      upsertNode(updated);
    } catch (error) {
      pushToast(error instanceof Error ? error.message : '重命名失败', 'error');
    }
  };

  /** 移到回收站 */
  const handleDelete = async () => {
    try {
      await api.deleteToTrash(node.uid);
      removeNode(node.uid);

      // 如果正在编辑的笔记就是被删掉的那个（或在它下面），要关掉编辑器。
      // 否则用户会看到一个"文件已经不在磁盘上"的编辑器，
      // 下次保存还会报错，让人摸不着头脑。
      const openUid = useEditorStore.getState().uid;
      if (openUid && isAncestor(node.uid, openUid)) {
        closeNote();
      }

      pushToast(`已把「${node.title}」移到回收站`, 'success');
    } catch (error) {
      pushToast(error instanceof Error ? error.message : '删除失败', 'error');
    }
  };

  /** 切换书签（收藏 / 取消收藏） */
  const handleToggleStar = async () => {
    try {
      // 后端返回切换后的节点（isStarred 已是新状态），用它更新缓存
      const updated = await api.toggleStar(node.uid);
      upsertNode(updated);
    } catch (error) {
      pushToast(error instanceof Error ? error.message : '切换书签失败', 'error');
    }
  };

  /* ------------------------------------------------------------------
   *  拖拽移动（原生 HTML5 拖放）
   * ----------------------------------------------------------------*/

  /** 开始拖动这一行 */
  const handleDragStart = (event: DragEvent<HTMLDivElement>) => {
    // Firefox 要求必须调用 setData，否则根本不会开始拖拽
    event.dataTransfer.setData('text/plain', node.uid);
    event.dataTransfer.effectAllowed = 'move';
    setDragging(node.uid);
  };

  /** 拖动结束（不管是成功放下还是拖到外面取消） */
  const handleDragEnd = () => {
    clearDrag();
  };

  /** 鼠标拖着经过这一行 */
  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    // 没有在拖东西，或者拖的就是自己 → 不处理
    if (!draggingUid || draggingUid === node.uid) {
      return;
    }
    // preventDefault 是"允许放下"的关键：不调用它，drop 事件根本不会触发
    event.preventDefault();
    // 阻止冒泡：不然外层（树面板的"放到库根"区域）也会把这里当成放置目标
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    setDropTarget({ uid: node.uid, position: computeDropPosition(event, isFolder) });
  };

  /** 鼠标离开这一行 */
  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    // 只有真正离开整行（而不是移到行内的子元素上）才清除高亮，否则会闪
    const related = event.relatedTarget instanceof Node ? event.relatedTarget : null;
    if (related && event.currentTarget.contains(related)) {
      return;
    }
    if (dropTarget?.uid === node.uid) {
      setDropTarget(null);
    }
  };

  /** 在这一行放下 */
  const handleDrop = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();

    // 直接从 store 读最新的放置目标，不依赖组件闭包里那份（更保险）
    const { draggingUid: dragged, dropTarget: target } = useDragStore.getState();
    clearDrag();

    if (!dragged || !target || dragged === node.uid) {
      return;
    }
    // 笔记不能有子节点，所以只有文件夹才能"放进去"
    if (target.position === 'inside' && !isFolder) {
      return;
    }

    if (target.position === 'inside') {
      // 放进这个文件夹里（放到它的末尾）
      await moveNode(dragged, node.uid);
      return;
    }

    // 插到目标节点的前面 / 后面 → 变成"目标节点的兄弟"
    // 这里用 getState() 读数据是安全的：只有真正放下那一刻才需要最新的同级列表，
    // 不需要为它建立订阅（否则每棵树变动都会让所有行重新渲染）。
    const { childIds, nodes } = useTreeStore.getState();
    const targetParentUid = node.parentUid;
    const siblings = childIds[targetParentUid ?? ROOT_KEY] ?? [];
    const targetIndex = siblings.indexOf(node.uid);
    if (targetIndex === -1) {
      return;
    }
    let insertIndex = target.position === 'after' ? targetIndex + 1 : targetIndex;

    // 后端计算插入位置时，会先把"被拖动的节点"从同级列表里去掉再插入。
    // 所以当被拖节点本来就在这一组、而且排在目标前面时，下标要减 1。
    const draggedNode = nodes[dragged];
    if (draggedNode && draggedNode.parentUid === targetParentUid) {
      const draggedIndex = siblings.indexOf(dragged);
      if (draggedIndex !== -1 && draggedIndex < insertIndex) {
        insertIndex -= 1;
      }
    }

    await moveNode(dragged, targetParentUid, insertIndex);
  };

  if (isRenaming) {
    // 重命名状态下，整个行换成一个输入框
    return (
      <div className="tree-row tree-row--renaming" style={{ paddingLeft: depth * 14 + 8 }}>
        <InlineInput
          initialValue={node.title}
          onCommit={(value) => void handleRename(value)}
          onCancel={() => setIsRenaming(false)}
        />
      </div>
    );
  }

  // 当前这一行是不是"放置目标"，以及放在哪个位置
  const dropClass =
    dropTarget && dropTarget.uid === node.uid ? ` tree-row--drop-${dropTarget.position}` : '';
  const draggingClass = draggingUid === node.uid ? ' tree-row--dragging' : '';

  return (
    <>
      <div
        className={`tree-row${isSelected ? ' tree-row--selected' : ''}${dropClass}${draggingClass}`}
        style={{ paddingLeft: depth * 14 + 8 }}
        onClick={handleClick}
        title={node.relPath}
        draggable={!isRenaming}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={(event) => void handleDrop(event)}
      >
        {/* 展开箭头：只有文件夹才有；空文件夹显示一个占位箭头保持对齐 */}
        <span className="tree-row__chevron">
          {isFolder ? (
            expanded ? (
              <ChevronDown size={14} aria-hidden="true" />
            ) : (
              <ChevronRight size={14} aria-hidden="true" />
            )
          ) : null}
        </span>

        {/* 图标：用 lucide 区分文件夹和笔记 */}
        <span className="tree-row__icon">
          {isFolder ? (
            expanded ? (
              <FolderOpen size={15} aria-hidden="true" />
            ) : (
              <Folder size={15} aria-hidden="true" />
            )
          ) : (
            <FileText size={15} aria-hidden="true" />
          )}
        </span>

        <span className="tree-row__title">{node.title || node.slug || '(未命名)'}</span>

        {/* 标签：只给笔记显示，文件夹没有标签 */}
        {!isFolder && node.tags.length > 0 && (
          <span className="tree-row__tags">
            {node.tags.slice(0, 3).map((tag) => (
              <span key={tag} className="tag-chip">
                {tag}
              </span>
            ))}
          </span>
        )}

        {/* 操作按钮：鼠标悬停在行上时出现 */}
        <span className="tree-row__actions">
          {/* 书签开关：实心 = 已收藏 */}
          <button
            type="button"
            title={node.isStarred ? '取消书签' : '加书签'}
            className={`tree-row__star${node.isStarred ? ' is-starred' : ''}`}
            onClick={(event) => {
              // 阻止冒泡，否则会触发外层的"打开笔记/展开文件夹"
              event.stopPropagation();
              void handleToggleStar();
            }}
          >
            <Star
              size={13}
              fill={node.isStarred ? 'currentColor' : 'none'}
              aria-hidden="true"
            />
          </button>
          <button
            type="button"
            title="重命名"
            onClick={(event) => {
              // 阻止冒泡，否则会触发外层的"打开笔记/展开文件夹"
              event.stopPropagation();
              setIsRenaming(true);
            }}
          >
            <Pencil size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            title="移到回收站"
            onClick={(event) => {
              event.stopPropagation();
              void handleDelete();
            }}
          >
            <Trash2 size={13} aria-hidden="true" />
          </button>
        </span>

        {isFolder && loading && <span className="tree-row__loading">加载中…</span>}
      </div>

      {/* 展开状态下递归渲染子节点 */}
      {isFolder && expanded && children.length > 0 && (
        <div className="tree-children">
          {children.map((child) => (
            <TreeNode key={child.uid} node={child} depth={depth + 1} />
          ))}
        </div>
      )}
    </>
  );
}
