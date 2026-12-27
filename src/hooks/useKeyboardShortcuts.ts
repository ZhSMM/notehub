/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 全局键盘快捷键。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - 监听的是 **window 的 keydown 事件**，而不是挂在某个组件上。
 *   为什么？因为快捷键应该在"焦点在任何地方"时都能用——
 *   焦点在目录树里按 Ctrl+S 也要能保存，焦点在搜索框里按 Ctrl+\ 也要能切视图。
 *   挂在 window 上就天然满足这一点。
 * - 每个快捷键都要调用 `event.preventDefault()`：
 *   不阻止默认行为的话，Ctrl+P 会弹出浏览器的"打印"对话框，Ctrl+S 会弹出"保存网页"。
 *
 * 快捷键一览：
 *   Ctrl+S   立刻保存当前笔记
 *   Ctrl+\   在 编辑 / 分屏 / 预览 三种模式间循环
 *   Ctrl+F   打开 / 关闭全文搜索面板
 *   Ctrl+P   聚焦全文搜索框（面板没开就先打开它）
 *   Ctrl+K   打开 / 关闭命令面板
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * 间接调用 save_note(uid, content)（通过 editorStore.save()）。
 * ============================================================================
 */

import { useEffect } from 'react';
import { useEditorStore } from '../store/editorStore';
import { useCommandStore } from '../store/commandStore';
import { useUiStore } from '../store/uiStore';
import { SEARCH_INPUT_ID } from '../components/search/SearchPanel';

export function useKeyboardShortcuts(): void {
  const save = useEditorStore((state) => state.save);
  const cycleViewMode = useUiStore((state) => state.cycleViewMode);
  const isSearchOpen = useUiStore((state) => state.isSearchOpen);
  const setSearchOpen = useUiStore((state) => state.setSearchOpen);
  const toggleCommandPalette = useCommandStore((state) => state.toggle);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      // 只处理带 Ctrl 的组合键（Mac 上是 Cmd，这里先按 Windows 为主做）
      if (!event.ctrlKey || event.altKey) {
        return;
      }

      const key = event.key.toLowerCase();

      // Ctrl+S —— 立刻保存
      if (key === 's') {
        event.preventDefault();
        void save();
        return;
      }

      // Ctrl+\ —— 切换视图模式
      // 注意 event.key 是 "\"（单个反斜杠），用 toLowerCase 不影响它
      if (event.key === '\\') {
        event.preventDefault();
        cycleViewMode();
        return;
      }

      // Ctrl+F —— 打开 / 关闭全文搜索面板
      if (key === 'f') {
        event.preventDefault();
        setSearchOpen(!isSearchOpen);
        return;
      }

      // Ctrl+K —— 打开 / 关闭命令面板
      if (key === 'k') {
        event.preventDefault();
        toggleCommandPalette();
        return;
      }

      // Ctrl+P —— 聚焦全文搜索框
      if (key === 'p') {
        event.preventDefault();
        // 面板没开就先打开，聚焦交给面板自己的 useEffect
        if (!isSearchOpen) {
          setSearchOpen(true);
          return;
        }
        const input = document.getElementById(SEARCH_INPUT_ID);
        if (input instanceof HTMLInputElement) {
          input.focus();
          input.select();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [save, cycleViewMode, isSearchOpen, setSearchOpen, toggleCommandPalette]);
}
