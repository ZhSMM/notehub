/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * "新建物应该放在哪里"的公共规则。
 *
 * 【为什么要抽出来】
 *   这个规则在两个地方都要用：
 *     1. 左栏目录树的「新建笔记 / 新建文件夹」按钮（TreePanel.tsx）；
 *     2. 命令面板里的「新建笔记 / 新建文件夹」命令（lib/commands.ts）。
 *   两处各写一遍的话，改了其中一处忘了另一处，
 *   就会出现"树上建的笔记在一个地方、面板建的笔记在另一个地方"这种怪问题。
 *
 * 【规则是什么】
 *   - 选中项是文件夹 → 新建到它里面；
 *   - 选中项是笔记   → 新建到它所在的文件夹里（和笔记平级）；
 *   - 什么都没选     → 新建到库根层级。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * 无。纯计算，读的是前端缓存的树。
 * ============================================================================
 */

import type { NodeDto } from '../api/types';

/** 新建目标：父目录 uid + 给人看的名字 */
export interface CreateTarget {
  /** 父目录 uid；null = 库根层级 */
  parentUid: string | null;
  /** 父目录的名字（显示在输入框上方，让用户知道会建在哪里） */
  label: string;
}

/**
 * 算出"新建物应该放在哪里"。
 *
 * @param nodes uid → 节点 的缓存
 * @param selectedUid 当前选中的节点 uid（可能是 null）
 */
export function resolveCreateTarget(
  nodes: Record<string, NodeDto>,
  selectedUid: string | null,
): CreateTarget {
  const selected = selectedUid ? nodes[selectedUid] : undefined;
  if (!selected) {
    // 什么都没选 → 库根层级
    return { parentUid: null, label: '库根' };
  }

  if (selected.kind === 0) {
    // 选中项是文件夹 → 建到它里面
    return { parentUid: selected.uid, label: selected.title || selected.slug };
  }

  // 选中项是笔记 → 建到它所在的文件夹里（和它平级）
  const parent = selected.parentUid ? nodes[selected.parentUid] : undefined;
  return {
    parentUid: selected.parentUid ?? null,
    label: parent ? parent.title || parent.slug : '库根',
  };
}
