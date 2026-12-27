/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 自动保存（防抖）逻辑。设计文档 §6.2 规定：**停止输入 800ms 后自动保存**。
 *
 * 为什么用"防抖"（debounce）而不是"节流"（throttle）？
 *   防抖 = 每次输入都重新计时，只有用户**停下来**才真正保存。
 *   如果用节流，每 800ms 就存一次盘，用户连续打字 10 秒会存 12 次，太浪费；
 *   防抖只会在停下来后存 1 次。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * 这个 hook 不碰后端，它只是"到点喊一声"。真正存盘的是 editorStore.save()。
 *
 * 【冲突期间会暂停】见下面 `hasConflict` 那段注释——这是"绝不丢用户数据"的关键一环。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * 间接调用 save_note(uid, content)（通过 editorStore.save()）。
 * ============================================================================
 */

import { useEffect, useRef } from 'react';
import { useUiStore } from '../store/uiStore';

export interface UseAutoSaveOptions {
  /** 当前打开的笔记 uid；null 表示没有笔记，不该保存 */
  uid: string | null;
  /** 当前编辑器内容（变化就重新计时） */
  content: string;
  /** 是否有未保存的改动 */
  isDirty: boolean;
  /** 真正执行保存的函数 */
  save: () => Promise<void>;
  /** 停止输入多久后保存，默认 800ms */
  delayMs?: number;
}

/**
 * 自动保存 hook。
 *
 * @param options 见 UseAutoSaveOptions
 *
 * 用法：
 * ```tsx
 * useAutoSave({ uid, content, isDirty: status === 'dirty', save });
 * ```
 */
export function useAutoSave(options: UseAutoSaveOptions): void {
  const { uid, content, isDirty, save, delayMs = 800 } = options;

  // 【冲突期间必须暂停自动保存】
  //   磁盘上的笔记被外部改了，而编辑器里也有没保存的改动——
  //   这时如果自动保存照常跑，会在用户看到冲突弹窗之前就把外部改动覆盖掉，
  //   "两边的改动都保住"这件事就根本不可能了。
  //   所以检测到冲突就停手，等用户自己选。
  const hasConflict = useUiStore((state) => state.conflict !== null);

  // 用 ref 保存计时器 id：它只是"内部的实现细节"，不需要触发重新渲染
  const timerRef = useRef<number | null>(null);

  // 把最新的 save 放进 ref，这样 effect 的依赖里不需要它，
  // 避免因为函数引用变化而反复重置计时器
  const saveRef = useRef(save);
  saveRef.current = save;

  useEffect(() => {
    // 清掉上一个计时器
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    // 没有笔记 / 没有改动 → 不需要保存
    if (!uid || !isDirty) {
      return;
    }

    // 有未解决的冲突 → 暂停自动保存（见上面的注释）
    if (hasConflict) {
      return;
    }

    // 重新计时：用户每敲一个键，这个 effect 就重跑一次，计时器被推后 800ms
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void saveRef.current();
    }, delayMs);

    // effect 的清理函数：组件卸载或依赖变化时执行
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [uid, content, isDirty, delayMs, hasConflict]);
}
