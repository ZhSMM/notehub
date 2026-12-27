/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 滚动同步的**纯逻辑**：源码行号 ↔ 预览块 的相互定位。
 *
 * 【为什么要单独抽一个文件】
 *   1. `hooks/useScrollSync.ts` 里混着 React 生命周期和 DOM 事件，
 *      真正"值得测"的只是两行算法：给定行号找块、给定视口找块。
 *   2. 抽出来之后，这个文件**没有任何 import**（连类型都不引），
 *      所以任何环境都能直接 import 它跑测试，不需要 jsdom、不需要 React。
 *   3. 以后要换掉 CodeMirror 或改预览结构，这个文件大概率不用动——
 *      它只认"块上有一个 data-src-line 属性"这一件事。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - **SourceBlock** 是"最小能力约定"：只要能 `getAttribute('data-src-line')` 就算一个块。
 *   HTML 元素天然满足，所以不用 import 任何 DOM 类型也能保持类型安全。
 * - **泛型 `<T extends SourceBlock>`** 让函数既接受 HTMLElement，
 *   也接受测试里的假对象，而且**返回值类型保持原样**（不会退化成基类）。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * 无。纯前端行为，不碰后端。
 * ============================================================================
 */

/**
 * 一个"带源码行号的块"最少要提供的能力。
 *
 * HTML 元素天然满足（`HTMLElement.getAttribute` 就是这个签名），
 * 所以前端不需要额外包一层。
 */
export interface SourceBlock {
  getAttribute(name: string): string | null;
}

/** 在 SourceBlock 之上再加一条：能报告自己在视口里的位置。 */
export interface SourceBlockWithRect extends SourceBlock {
  getBoundingClientRect(): { top: number; bottom: number };
}

/**
 * 二分查找：找出"起始行 ≤ 目标行"的**最后一个**块。
 *
 * 【为什么能二分】
 *   预览里的块是按文档顺序渲染的，`data-src-line` 也是**递增**的，
 *   所以这是一个有序数组上的"找最后一个 ≤ x"问题，O(log n)。
 *
 * @param blocks 按源码行递增排列的块
 * @param line 目标源码行号
 * @returns 命中的块；一个都没有时返回 null
 */
export function findBlockForLine<T extends SourceBlock>(
  blocks: readonly T[],
  line: number,
): T | null {
  let low = 0;
  let high = blocks.length - 1;
  let bestIndex = -1;

  while (low <= high) {
    const mid = (low + high) >> 1;
    const value = Number(blocks[mid].getAttribute('data-src-line'));
    if (!Number.isFinite(value)) {
      // 属性坏了（不该发生），跳过这个元素
      low = mid + 1;
      continue;
    }
    if (value <= line) {
      bestIndex = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return bestIndex >= 0 ? blocks[bestIndex] : null;
}

/**
 * 找出预览视口顶部那个块（第一个"底边还在视口里"的块）。
 *
 * @param blocks 按文档顺序排列的块
 * @param containerTop 预览滚动容器的顶边（视口上边界）
 * @returns 命中的块；全都滚出去了返回 null
 */
export function findTopVisibleBlock<T extends SourceBlockWithRect>(
  blocks: readonly T[],
  containerTop: number,
): T | null {
  for (const block of blocks) {
    const rect = block.getBoundingClientRect();
    // 底边还在容器顶部以下 → 这个块就是视口顶部的那一个
    if (rect.bottom > containerTop + 1) {
      return block;
    }
  }
  return null;
}
