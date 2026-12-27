/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 欢迎页：还没有打开任何笔记库时显示。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - 应用启动时 App.tsx 会先问后端"上次打开的库还在吗"（get_vault_info）；
 *   如果后端说没有，才显示这个页面。
 * - 「打开笔记库」按钮 → 弹系统目录选择框 → 把路径交给 App 去调 open_vault。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * open_vault(path) —— 由 App.tsx 调用（见 onOpenVault 属性）
 * ============================================================================
 */

import { useState } from 'react';
import { FolderOpen, NotebookPen } from 'lucide-react';
import { useUiStore } from '../../store/uiStore';
import { pickVaultDirectory } from '../common/vaultPicker';

export interface WelcomeScreenProps {
  /** 打开指定目录的笔记库（由 App 实现，负责调 open_vault 并切换界面） */
  onOpenVault: (path: string) => Promise<void>;
}

export function WelcomeScreen({ onOpenVault }: WelcomeScreenProps) {
  const [isOpening, setIsOpening] = useState(false);
  const pushToast = useUiStore((state) => state.pushToast);

  const handlePick = async () => {
    setIsOpening(true);
    try {
      const path = await pickVaultDirectory();
      if (!path) {
        // 用户点了取消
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
    <div className="welcome">
      <div className="welcome__card">
        <NotebookPen size={40} className="welcome__icon" aria-hidden="true" />
        <h1 className="welcome__title">欢迎使用 NoteHub</h1>
        <p className="welcome__desc">
          NoteHub 把你本地的 Markdown 文件夹变成一个可以浏览、编辑、预览的笔记库。
          <br />
          笔记就是普通的 <code>.md</code> 文件，可以用 Git 管理，也能用别的编辑器打开。
        </p>
        <button
          type="button"
          className="welcome__button"
          disabled={isOpening}
          onClick={() => void handlePick()}
        >
          <FolderOpen size={16} aria-hidden="true" />
          {isOpening ? '打开中…' : '打开笔记库'}
        </button>
        <p className="welcome__hint">
          选择一个空文件夹也可以，NoteHub 会在里面创建索引数据库（放在系统应用数据目录，不会污染你的文件夹）。
        </p>
      </div>
    </div>
  );
}
