/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 拖拽移动的状态仓库。
 *
 * 【为什么拖拽状态要单独放一个 store】
 *   一次拖拽会横跨很多组件：被拖的行要知道"我在拖"，
 *   鼠标经过的行要知道"我是放置目标"，树面板要知道"根层级是不是放置目标"。
 *   这些组件互相之间没有父子关系，用 store 传递最直接。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - `draggingUid`：正在被拖动的节点 uid（null = 当前没有在拖）
 * - `dropTarget`：当前高亮的放置目标
 *     · uid = null  → 放到库根层级
 *     · position = 'inside' → 放进这个文件夹里
 *     · position = 'before' / 'after' → 插到这个节点的前面 / 后面（同级重排）
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * 拖拽本身不调后端；真正落地时由 treeStore.moveNode() 调 move_node(uid, newParentUid, index)。
 * ============================================================================
 */

import { create } from 'zustand';

/** 放置位置 */
export type DropPosition = 'before' | 'inside' | 'after';

/** 当前的放置目标 */
export interface DropTarget {
  /** 目标节点 uid；null 表示"库根层级" */
  uid: string | null;
  /** 放在目标节点的哪个位置 */
  position: DropPosition;
}

interface DragState {
  /** 正在被拖动的节点 uid */
  draggingUid: string | null;
  /** 当前高亮的放置目标；null 表示当前没有放置目标 */
  dropTarget: DropTarget | null;

  /** 开始拖动 / 结束拖动 */
  setDragging: (uid: string | null) => void;
  /** 设置 / 清除放置目标 */
  setDropTarget: (target: DropTarget | null) => void;
  /** 全部清空（拖动结束时调用） */
  clear: () => void;
}

export const useDragStore = create<DragState>()((set) => ({
  draggingUid: null,
  dropTarget: null,

  setDragging: (uid) => set({ draggingUid: uid }),
  setDropTarget: (target) => set({ dropTarget: target }),
  clear: () => set({ draggingUid: null, dropTarget: null }),
}));
