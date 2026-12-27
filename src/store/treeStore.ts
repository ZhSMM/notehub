/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 目录树的数据仓库。树的**唯一真相来源在后端**（SQLite 索引），
 * 前端这里只做缓存：显示什么就缓存什么，不做乐观更新。
 *
 * 为什么不做乐观更新？（DESIGN.md §9.2 有解释）
 *   移动 / 重命名节点涉及防环检查、路径重算、同名冲突处理等一堆规则。
 *   如果前端先"假装移动成功了"，万一后端最后报错，界面就和磁盘对不上了，
 *   排查起来极其痛苦。所以规矩是：**调后端 → 成功后刷新**。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - `nodes`：uid → 节点对象 的字典，用 uid 当 key 是为了 O(1) 查节点；
 * - `childIds`：父 uid → 子 uid 列表，字典里专门用一个"根"占位 key 存根层级；
 * - `expanded`：哪些文件夹是展开的（纯界面状态，可以随便改）；
 * - `loadChildren` / `toggleFolder`：懒加载的核心动作。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * get_tree(parentUid) —— 取子节点
 * create_note / create_folder / rename_node / delete_to_trash —— 写操作
 * 事件：tree-changed —— 后端广播"树变了"，收到后调用 refreshExpanded()
 * ============================================================================
 */

import { create } from 'zustand';
import type { NodeDto } from '../api/types';
import * as api from '../api/client';
import { useUiStore } from './uiStore';

/**
 * 根层级在 `childIds` 里的占位 key。
 *
 * 为什么需要它？因为根层级没有真实的 parentUid（是 null），
 * 而 JS 对象的 key 只能是 string，不能是 null/undefined。
 * 用一个绝不会和 UUID 撞车的字符串占位即可。
 */
export const ROOT_KEY = '__root__';

interface TreeState {
  /** uid → 节点 */
  nodes: Record<string, NodeDto>;
  /** 父 uid（或 ROOT_KEY）→ 子 uid 列表 */
  childIds: Record<string, string[]>;
  /** 展开的文件夹 uid 集合 */
  expanded: Set<string>;
  /** 正在加载子节点的文件夹 uid 集合（用来显示"加载中"） */
  loadingUids: Set<string>;
  /** 当前选中的节点 uid */
  selectedUid: string | null;
  /** 根层级是否已经加载过 */
  rootLoaded: boolean;

  /** 加载库根层级 */
  loadRoot: () => Promise<void>;
  /** 加载某个文件夹的子节点（懒加载） */
  loadChildren: (parentUid: string) => Promise<void>;
  /** 展开 / 折叠一个文件夹 */
  toggleFolder: (uid: string) => Promise<void>;
  /** 设置当前选中节点 */
  setSelectedUid: (uid: string | null) => void;
  /** 把一个节点写进缓存（后端返回最新节点时调用） */
  upsertNode: (node: NodeDto) => void;
  /** 从缓存里移除一个节点及其所有后代 */
  removeNode: (uid: string) => void;
  /** 判断 ancestorUid 是否是 uid 的祖先目录（或就是 uid 自己） */
  isAncestor: (ancestorUid: string, uid: string) => boolean;
  /** 清空整棵树的缓存（切换笔记库时用） */
  reset: () => void;
  /**
   * 移动节点（拖拽用）：换父目录 / 同级重排。
   *
   * @param uid 被移动的节点 uid
   * @param newParentUid 目标父目录 uid；null = 移到库根（后端语义）
   * @param index 目标位置（同级列表下标）；不传 = 追加到末尾
   */
  moveNode: (uid: string, newParentUid: string | null, index?: number) => Promise<void>;
  /** 重新拉取根层级 + 所有已展开的文件夹（收到 tree-changed 事件时调用） */
  refreshExpanded: () => Promise<void>;
}

/**
 * 把子节点列表写进 `childIds`。
 *
 * 抽成独立函数是因为 `loadRoot` 和 `loadChildren` 的差别只是"父 key"不同，
 * 逻辑完全一样——重复写两遍容易出现"一处改了另一处忘了改"的 bug。
 */
function withChildren(
  childIds: Record<string, string[]>,
  parentKey: string,
  children: NodeDto[],
): Record<string, string[]> {
  return {
    ...childIds,
    [parentKey]: children.map((child) => child.uid),
  };
}

export const useTreeStore = create<TreeState>()((set, get) => ({
  nodes: {},
  childIds: {},
  expanded: new Set<string>(),
  loadingUids: new Set<string>(),
  selectedUid: null,
  rootLoaded: false,

  loadRoot: async () => {
    try {
      const children = await api.getTree(null);
      set((state) => ({
        nodes: { ...state.nodes, ...indexByUid(children) },
        childIds: withChildren(state.childIds, ROOT_KEY, children),
        rootLoaded: true,
      }));
    } catch (error) {
      // 加载失败不要把整个界面搞崩，弹个提示让用户知道发生了什么
      useUiStore.getState().pushToast(describeError(error, '加载目录树失败'), 'error');
    }
  },

  loadChildren: async (parentUid) => {
    // 先标记"加载中"，避免用户连点两下触发两次请求
    set((state) => ({
      loadingUids: new Set(state.loadingUids).add(parentUid),
    }));
    try {
      const children = await api.getTree(parentUid);
      set((state) => ({
        nodes: { ...state.nodes, ...indexByUid(children) },
        childIds: withChildren(state.childIds, parentUid, children),
      }));
    } catch (error) {
      useUiStore.getState().pushToast(describeError(error, '加载子目录失败'), 'error');
    } finally {
      set((state) => {
        const loadingUids = new Set(state.loadingUids);
        loadingUids.delete(parentUid);
        return { loadingUids };
      });
    }
  },

  toggleFolder: async (uid) => {
    const { expanded } = get();
    const isExpanded = expanded.has(uid);

    if (isExpanded) {
      // 折叠：只改展开状态，已经加载出来的子节点保留在缓存里（再次展开会更快）
      set((state) => {
        const next = new Set(state.expanded);
        next.delete(uid);
        return { expanded: next };
      });
      return;
    }

    // 展开：先改状态（界面立刻响应），再加载子节点
    set((state) => {
      const next = new Set(state.expanded);
      next.add(uid);
      return { expanded: next };
    });

    const alreadyLoaded = get().childIds[uid] !== undefined;
    if (!alreadyLoaded) {
      await get().loadChildren(uid);
    }
  },

  setSelectedUid: (uid) => set({ selectedUid: uid }),

  upsertNode: (node) => {
    set((state) => {
      const nodes = { ...state.nodes, [node.uid]: node };
      const parentKey = node.parentUid ?? ROOT_KEY;
      const siblings = state.childIds[parentKey] ?? [];
      // 已经在这个列表里就只更新数据；不在就追加到末尾
      const exists = siblings.includes(node.uid);
      const childIds = {
        ...state.childIds,
        [parentKey]: exists ? siblings : [...siblings, node.uid],
      };
      return { nodes, childIds };
    });
  },

  removeNode: (uid) => {
    set((state) => {
      const node = state.nodes[uid];
      const nodes = { ...state.nodes };

      // 先递归删掉所有后代（文件夹里可能还套着很多层）
      for (const childUid of state.childIds[uid] ?? []) {
        collectDescendants(state, childUid, nodes);
      }
      delete nodes[uid];

      // 从父节点的子列表里摘掉
      const parentKey = node?.parentUid ?? ROOT_KEY;
      const siblings = state.childIds[parentKey] ?? [];
      const childIds = {
        ...state.childIds,
        [parentKey]: siblings.filter((childUid) => childUid !== uid),
      };
      delete childIds[uid];

      return { nodes, childIds };
    });
  },

  isAncestor: (ancestorUid, uid) => {
    const { nodes } = get();
    // 沿着 parentUid 一路向上回溯，看能不能走到 ancestorUid
    let current: NodeDto | undefined = nodes[uid];
    // 最多回溯 100 层，防止数据异常时死循环
    for (let depth = 0; current && depth < 100; depth += 1) {
      if (current.uid === ancestorUid) {
        return true;
      }
      current = current.parentUid ? nodes[current.parentUid] : undefined;
    }
    return false;
  },

  reset: () => {
    // 换库时把旧库的缓存全部丢掉，避免搜索框里还能搜到上一个库的笔记
    set({
      nodes: {},
      childIds: {},
      expanded: new Set<string>(),
      loadingUids: new Set<string>(),
      selectedUid: null,
      rootLoaded: false,
    });
  },

  moveNode: async (uid, newParentUid, index) => {
    const { pushToast } = useUiStore.getState();
    try {
      const moved = await api.moveNode(uid, newParentUid, index);

      // 后端语义：newParentUid = null 表示「移到库根」。
      // 后端会做防环校验（不能把节点拖进它自己的子节点下），
      // 失败时 invoke 直接 reject，上面的 catch 会把错误弹出来。
      // 这里再兜一层"结果不符"的检查，避免任何后端行为变化被静默吞掉。
      const movedToRoot = newParentUid === null;
      if (movedToRoot && moved.parentUid !== null) {
        pushToast('节点没有移动到库根，请重试', 'error');
      }

      // 立刻刷新一次，让界面马上反映移动结果。
      // （后端也会广播 tree-changed，那次刷新是幂等的，重复执行没有副作用。）
      await get().refreshExpanded();
    } catch (error) {
      const message = error instanceof Error ? error.message : '移动失败';
      pushToast(message, 'error');
    }
  },

  refreshExpanded: async () => {
    const { expanded, childIds } = get();

    // 根层级一定要刷新
    const rootPromise = api.getTree(null).catch(() => null);

    // 所有展开的文件夹也要刷新（只有加载过的才刷，避免凭空多出请求）
    const folderPromises = Array.from(expanded)
      .filter((uid) => childIds[uid] !== undefined)
      .map((uid) =>
        api.getTree(uid).then((children) => ({ uid, children })).catch(() => null),
      );

    const [root, folders] = await Promise.all([rootPromise, Promise.all(folderPromises)]);

    set((state) => {
      let nodes = { ...state.nodes };
      let childIds = { ...state.childIds };

      if (root) {
        nodes = { ...nodes, ...indexByUid(root) };
        childIds = withChildren(childIds, ROOT_KEY, root);
      }
      for (const entry of folders) {
        if (!entry) {
          continue;
        }
        nodes = { ...nodes, ...indexByUid(entry.children) };
        childIds = withChildren(childIds, entry.uid, entry.children);
      }

      return { nodes, childIds, rootLoaded: root !== null || state.rootLoaded };
    });
  },
}));

/** 把节点数组转成「uid → 节点」的字典 */
function indexByUid(nodes: NodeDto[]): Record<string, NodeDto> {
  const result: Record<string, NodeDto> = {};
  for (const node of nodes) {
    result[node.uid] = node;
  }
  return result;
}

/** 递归收集某个节点的所有后代 uid（用于删除时清理缓存） */
function collectDescendants(
  state: TreeState,
  uid: string,
  target: Record<string, NodeDto>,
): void {
  for (const childUid of state.childIds[uid] ?? []) {
    collectDescendants(state, childUid, target);
    delete target[childUid];
  }
}

/** 从任意错误对象里取出可读文案 */
function describeError(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}
