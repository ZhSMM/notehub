/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 顶栏：库名 + 视图切换 + 重建索引 + 打开其它库。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - 「视图切换」只是改 uiStore 里的 viewMode，App.tsx 根据它决定显示哪些面板；
 * - 「重建索引」调 reindex_vault，把返回的统计结果用 toast 告诉用户
 *   （耗时多久、扫了多少个文件），这是 DESIGN.md §5.1 第 3 层同步机制。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * reindex_vault() —— 全量重建索引
 * get_vault_info() —— 重建后刷新顶栏显示的节点数
 * open_vault(path) —— 打开其它库
 * ============================================================================
 */
import { useState } from 'react';
import {
  Columns2,
  Download,
  Eye,
  FolderOpen,
  Link2,
  PencilLine,
  RefreshCw,
  Search,
  Settings,
  Star,
  Trash2,
} from 'lucide-react';
import * as api from '../../api/client';
import { useTreeStore } from '../../store/treeStore';
import { useUiStore, type ViewMode } from '../../store/uiStore';
import { pickVaultDirectory } from './vaultPicker';

/** 顶栏上"打开其它库"之后要执行的动作，由 App 传进来 */
export interface ToolbarProps {
  /** 打开一个新库（App 负责调用 open_vault 并刷新界面） */
  onOpenVault: (path: string) => Promise<void>;
}

/** 三种视图模式及其图标 */
const VIEW_OPTIONS: { mode: ViewMode; label: string; icon: typeof PencilLine }[] = [
  { mode: 'edit', label: '编辑', icon: PencilLine },
  { mode: 'split', label: '分屏', icon: Columns2 },
  { mode: 'preview', label: '预览', icon: Eye },
];

export function Toolbar({ onOpenVault }: ToolbarProps) {
  const [isReindexing, setIsReindexing] = useState(false);
  const [isOpening, setIsOpening] = useState(false);

  const viewMode = useUiStore((state) => state.viewMode);
  const setViewMode = useUiStore((state) => state.setViewMode);
  const vaultInfo = useUiStore((state) => state.vaultInfo);
  const setVaultInfo = useUiStore((state) => state.setVaultInfo);
  const pushToast = useUiStore((state) => state.pushToast);
  const isSearchOpen = useUiStore((state) => state.isSearchOpen);
  const setSearchOpen = useUiStore((state) => state.setSearchOpen);
  const setTrashOpen = useUiStore((state) => state.setTrashOpen);
  const setStarredOpen = useUiStore((state) => state.setStarredOpen);
  const setBackupOpen = useUiStore((state) => state.setBackupOpen);
  const setSettingsOpen = useUiStore((state) => state.setSettingsOpen);
  const scrollSyncEnabled = useUiStore((state) => state.scrollSyncEnabled);
  const setScrollSyncEnabled = useUiStore((state) => state.setScrollSyncEnabled);
  const refreshExpanded = useTreeStore((state) => state.refreshExpanded);

  /** 重建索引 */
  const handleReindex = async () => {
    setIsReindexing(true);
    try {
      const report = await api.reindexVault();
      pushToast(
        `索引已重建：扫描 ${report.scanned} 个文件，新增 ${report.added}，更新 ${report.updated}，移除 ${report.removed}，耗时 ${report.durationMs} ms`,
        'success',
      );
      // 索引变了，节点统计也可能变了 → 顺手刷新一下库信息
      const info = await api.getVaultInfo();
      setVaultInfo(info);
      // 再把当前展开的部分重新拉一遍
      await refreshExpanded();
    } catch (error) {
      pushToast(error instanceof Error ? error.message : '重建索引失败', 'error');
    } finally {
      setIsReindexing(false);
    }
  };

  /** 打开其它库 */
  const handleOpenOtherVault = async () => {
    setIsOpening(true);
    try {
      const path = await pickVaultDirectory();
      if (!path) {
        // 用户取消了，什么都不做
        return;
      }
      await onOpenVault(path);
    } catch (error) {
      pushToast(error instanceof Error ? error.message : '打开笔记库失败', 'error');
    } finally {
      setIsOpening(false);
    }
  };

  return (
    <header className="toolbar">
      <div className="toolbar__left">
        <span className="toolbar__logo">NoteHub</span>
        <span className="toolbar__vault" title={vaultInfo?.path ?? ''}>
          {vaultInfo ? vaultInfo.name : '未打开笔记库'}
        </span>
      </div>

      <div className="toolbar__center">
        <div className="segmented" role="group" aria-label="视图模式">
          {VIEW_OPTIONS.map((option) => {
            const Icon = option.icon;
            return (
              <button
                key={option.mode}
                type="button"
                className={`segmented__button${viewMode === option.mode ? ' is-active' : ''}`}
                title={`${option.label}模式（Ctrl+\\ 切换）`}
                onClick={() => setViewMode(option.mode)}
              >
                <Icon size={14} aria-hidden="true" />
                {option.label}
              </button>
            );
          })}
        </div>

        {/* 滚动同步开关：只在分屏模式下有意义 */}
        <button
          type="button"
          className={`toolbar__button toolbar__button--sync${scrollSyncEnabled ? ' is-active' : ''}`}
          disabled={viewMode !== 'split'}
          title={
            viewMode === 'split'
              ? scrollSyncEnabled
                ? '已开启滚动同步：编辑器与预览会互相跟随（点击关闭）'
                : '滚动同步已关闭（点击开启）'
              : '滚动同步只在「分屏」模式下可用'
          }
          onClick={() => setScrollSyncEnabled(!scrollSyncEnabled)}
        >
          <Link2 size={14} aria-hidden="true" />
          同步
        </button>
      </div>

      <div className="toolbar__right">
        <button
          type="button"
          className={`toolbar__button${isSearchOpen ? ' is-active' : ''}`}
          title="全文搜索（Ctrl+F）"
          onClick={() => setSearchOpen(!isSearchOpen)}
        >
          <Search size={14} aria-hidden="true" />
          搜索
        </button>
        <button
          type="button"
          className="toolbar__button"
          title="回收站：查看被删除的笔记并还原"
          onClick={() => setTrashOpen(true)}
        >
          <Trash2 size={14} aria-hidden="true" />
          回收站
        </button>
        <button
          type="button"
          className="toolbar__button"
          title="书签：查看收藏的笔记"
          onClick={() => setStarredOpen(true)}
        >
          <Star size={14} aria-hidden="true" />
          书签
        </button>
        <button
          type="button"
          className="toolbar__button"
          title="导入 / 导出：把笔记导出成标准 Markdown / ZIP，或把文件导回库里"
          onClick={() => setBackupOpen(true)}
        >
          <Download size={14} aria-hidden="true" />
          导入 / 导出
        </button>
        <button
          type="button"
          className="toolbar__button"
          disabled={isReindexing}
          title="扫描整个库，重新建立索引（索引损坏或换机器后使用）"
          onClick={() => void handleReindex()}
        >
          <RefreshCw size={14} className={isReindexing ? 'is-spinning' : ''} aria-hidden="true" />
          {isReindexing ? '重建中…' : '重建索引'}
        </button>
        <button
          type="button"
          className="toolbar__button"
          title="应用设置：回收站保留期、笔记 ID 回写等"
          onClick={() => setSettingsOpen(true)}
        >
          <Settings size={14} aria-hidden="true" />
          设置
        </button>
        <button
          type="button"
          className="toolbar__button"
          title="打开其它库"
          onClick={() => void handleOpenOtherVault()}
          disabled={isOpening}
        >
          <FolderOpen size={14} aria-hidden="true" />
          打开其它库
        </button>
      </div>
    </header>
  );
}
