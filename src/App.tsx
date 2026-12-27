/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 应用根组件：负责"启动流程"和"整体布局"。
 *
 * 启动流程（三步）：
 *   1. **先订阅 `vault-opened` 事件，再调 `get_vault_info`**：
 *        - 有库 → 直接进主界面（后端记住了上次的库）；
 *        - 没有库 → 显示欢迎页；但后端可能正在异步开库
 *          （命令行参数启动的情况），那时事件会把它带回来。
 *   2. 主界面渲染：顶栏 + 左树 + 中编辑器 + 右预览 + 底栏
 *   3. 订阅后端事件（tree-changed）和全局快捷键
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - `phase` 是一个三态的"启动阶段"，对应三种完全不同的界面；
 * - 「打开其它库」和欢迎页的「打开笔记库」走的是同一个函数 handleOpenVault，
 *   所以两处行为一定是一致的；
 * - **"先订阅再查询"的顺序不能反**：反了就会出现"查询时库还没开好 → 拿到 null →
 *   永远停在欢迎页"的竞态（这个坑真的踩过）。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * get_vault_info() / open_vault(path) / get_tree(parentUid)
 * 事件：tree-changed、vault-opened
 * ============================================================================
 */

import { useCallback, useEffect, useState } from 'react';
import * as api from './api/client';
import type { VaultInfo } from './api/types';
import { BackupPanel } from './components/backup/BackupPanel';
import { EditorPane } from './components/editor/EditorPane';
import { PreviewPane } from './components/preview/PreviewPane';
import { StatusBar } from './components/common/StatusBar';
import { CommandPalette } from './components/common/CommandPalette';
import { ConflictDialog } from './components/common/ConflictDialog';
import { SettingsPanel } from './components/common/SettingsPanel';
import { ToastHost } from './components/common/ToastHost';
import { Toolbar } from './components/common/Toolbar';
import { SearchPanel } from './components/search/SearchPanel';
import { StarredPanel } from './components/star/StarredPanel';
import { TrashPanel } from './components/trash/TrashPanel';
import { TreePanel } from './components/tree/TreePanel';
import { WelcomeScreen } from './components/welcome/WelcomeScreen';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { useExternalChangeWatch } from './hooks/useExternalChangeWatch';
import { useScrollSync } from './hooks/useScrollSync';
import { useTreeEvents } from './hooks/useTreeEvents';
import { useEditorStore } from './store/editorStore';
import { useTagStore } from './store/tagStore';
import { useTreeStore } from './store/treeStore';
import { useUiStore } from './store/uiStore';
import { useWikilinkStore } from './store/wikilinkStore';
import { preloadLanguages } from './components/preview/highlight';

/** 启动阶段 */
type AppPhase = 'loading' | 'welcome' | 'ready';

export default function App() {
  const [phase, setPhase] = useState<AppPhase>('loading');

  const viewMode = useUiStore((state) => state.viewMode);
  const setVaultInfo = useUiStore((state) => state.setVaultInfo);
  const pushToast = useUiStore((state) => state.pushToast);
  const scrollSyncEnabled = useUiStore((state) => state.scrollSyncEnabled);

  // 后端广播树变化时刷新目录树
  useTreeEvents();
  // 检测"当前笔记被外部改了"——两边都改过就弹冲突对话框（R4 红线）
  useExternalChangeWatch();
  // 全局快捷键（Ctrl+S / Ctrl+\ / Ctrl+P / Ctrl+F）
  useKeyboardShortcuts();
  // 编辑器 ↔ 预览的滚动同步：只在分屏模式下启用
  useScrollSync(viewMode === 'split' && scrollSyncEnabled);

  // ---- 启动流程 ----
  //
  // 【顺序很重要：先订阅事件，再查库】
  //   应用可以用命令行参数启动并直接打开某个库，后端是**异步**开库的。
  //   如果只查一次，查询发生在开库完成之前就会拿到 null，
  //   前端会永远停在欢迎页（因为之后没人再通知它"库开了"）。
  //   先订阅 → 后查询，两种时序都能覆盖：
  //     · 库后开 → 事件会到；
  //     · 库早开 → 查询直接拿到（状态已经写进去了）。
  useEffect(() => {
    // 组件卸载后不要再 setState（React 会警告）
    let cancelled = false;
    let unlisten: (() => void) | undefined;

    // 代码高亮的语言包是**动态加载**的（highlight.js 的语言模块太大，
    // 不可能全打进首屏）。这里先把它们加载好，
    // 用户打开带代码块的笔记时就能直接看到高亮，而不是先白一片再变色。
    // 不 await：就算加载失败，也不该挡住应用启动。
    void preloadLanguages();

    // 记录"已经处理过哪个库"，避免命令返回和事件通知各做一遍同样的活
    const appliedPath = { current: null as string | null };

    /** 把一个库的信息应用到界面上（换库 = 重置所有派生状态）。 */
    const applyVault = async (info: VaultInfo) => {
      if (cancelled || appliedPath.current === info.path) {
        return;
      }
      appliedPath.current = info.path;
      setVaultInfo(info);
      // 换库了，之前打开的笔记属于旧库，必须关掉
      useEditorStore.getState().closeNote();
      // 把旧库的树缓存清空，再重新拉新库的根层级
      useTreeStore.getState().reset();
      await useTreeStore.getState().loadRoot();
      // 标签和双链标题表都是派生数据，也要重新拉
      await useTagStore.getState().refreshTags();
      await useWikilinkStore.getState().refresh();
      if (!cancelled) {
        setPhase('ready');
      }
    };

    // 1. 先订阅"库已打开"事件
    api
      .onVaultOpened((info) => {
        void applyVault(info);
      })
      .then((stop) => {
        if (cancelled) {
          stop();
        } else {
          unlisten = stop;
        }
      })
      .catch(() => {
        // 浏览器里直接开 Vite 页面时没有 Tauri 运行时，属于预期情况
      });

    // 2. 再查一次当前库（可能早就开好了）
    const bootstrap = async () => {
      try {
        const info = await api.getVaultInfo();
        if (cancelled) {
          return;
        }
        if (info) {
          await applyVault(info);
        } else {
          // 库里没有 → 欢迎页。但后端可能正在异步开库（命令行启动的情况），
          // 那时 `vault-opened` 事件会把它带回来，所以先停在这儿等。
          setPhase('welcome');
        }
      } catch (error) {
        // 在浏览器里直接打开 Vite 页面（没有 Tauri 运行时）时会走到这里，
        // 属于预期情况：提示一下就好，不要让整个界面崩掉
        if (!cancelled) {
          setPhase('welcome');
          pushToast('无法连接后端，请通过 NoteHub 桌面应用打开', 'error');
        }
      }
    };

    void bootstrap();

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [setVaultInfo, pushToast]);

  /**
   * 打开一个笔记库。
   *
   * 欢迎页和顶栏的「打开其它库」共用这个函数。
   */
  const handleOpenVault = useCallback(
    async (path: string) => {
      const info = await api.openVault(path);
      setVaultInfo(info);
      // 换库了，之前打开的笔记属于旧库，必须关掉
      useEditorStore.getState().closeNote();
      // 把旧库的树缓存清空，再重新拉新库的根层级
      useTreeStore.getState().reset();
      await useTreeStore.getState().loadRoot();
      // 新库的标签也要重新拉
      await useTagStore.getState().refreshTags();
      // 新库的双链标题表也要重新拉
      await useWikilinkStore.getState().refresh();
      setPhase('ready');
    },
    [setVaultInfo],
  );

  if (phase === 'loading') {
    return (
      <div className="app-loading">
        <span className="app-loading__spinner" />
        正在加载…
      </div>
    );
  }

  if (phase === 'welcome') {
    return (
      <>
        <WelcomeScreen onOpenVault={handleOpenVault} />
        <ToastHost />
      </>
    );
  }

  return (
    <div className="app-shell">
      <Toolbar onOpenVault={handleOpenVault} />

      <div className="app-body">
        {/* 左：目录树（搜索面板浮在它上面） */}
        <div className="app-sidebar">
          <TreePanel />
          <SearchPanel />
        </div>

        {/* 中 + 右：编辑器和预览，模式决定显示哪几个 */}
        <div className={`panes panes--${viewMode}`}>
          {(viewMode === 'edit' || viewMode === 'split') && <EditorPane />}
          {(viewMode === 'preview' || viewMode === 'split') && <PreviewPane />}
        </div>
      </div>

      <StatusBar />
      <BackupPanel />
      <StarredPanel />
      <TrashPanel />
      <SettingsPanel />
      {/* 外部修改冲突对话框（只在真的冲突时才渲染内容） */}
      <ConflictDialog />
      {/* 命令面板（Ctrl+K 唤起；没打开时不渲染任何东西） */}
      <CommandPalette />
      <ToastHost />
    </div>
  );
}
