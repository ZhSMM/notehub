/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * "外部修改冲突"对话框。
 *
 * 【场景】
 *   用户在 VSCode 里改了笔记 A，同时在 NoteHub 里也改了笔记 A（还没保存）。
 *   两份改动不一样，谁也不能直接覆盖谁——必须让用户决定。
 *
 * 【三个选项分别意味着什么】
 *   - 重新载入：放弃编辑框里那份（未保存）的改动，用磁盘上的最新内容。
 *     → 编辑器里没保存的东西会丢，所以这个按钮标成危险色。
 *   - 保留我的：把编辑框里那份写回磁盘，覆盖外部改动。
 *     → VSCode 那边改的东西会丢（但它在磁盘上改的那份已经被应用覆盖了）。
 *   - 另存为：把编辑框里那份存到**另一个文件**，两边都保住。
 *     → 唯一不丢任何东西的选项，所以是主推按钮。
 *
 * 【为什么按 Esc 什么都不做】
 *   冲突不是"取消一下就算了"的事——用户还没决定谁对谁错。
 *   所以 Esc 只是把对话框留着，不做任何事（避免误触导致丢数据）。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * save_note_as(uid, content, destPath) —— "另存为"时把编辑框内容写到新文件
 * ============================================================================
 */

import { useEffect, useState } from 'react';
import { save } from '@tauri-apps/plugin-dialog';
import { AlertTriangle, FileDown, RefreshCw, Save } from 'lucide-react';
import * as api from '../../api/client';
import { joinFrontMatter } from '../preview/frontMatter';
import { useEditorStore } from '../../store/editorStore';
import { useUiStore } from '../../store/uiStore';

export function ConflictDialog() {
  const conflict = useUiStore((state) => state.conflict);
  const setConflict = useUiStore((state) => state.setConflict);
  const pushToast = useUiStore((state) => state.pushToast);
  const [busy, setBusy] = useState(false);

  // 冲突期间关掉对话框 = 什么都不做（不能当成"取消"）
  useEffect(() => {
    if (!conflict) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [conflict]);

  if (!conflict) {
    return null;
  }

  /** 方案一：放弃我的改动，用磁盘上的内容 */
  const handleReload = () => {
    // 注意：这里**不能**直接改 store 的 content——
    // 编辑器（CodeMirror 的文档）才是真相，store 只是它的镜像。
    // 正确做法是"请编辑器把内容换成这个"，由 EditorPane 真正执行替换。
    useEditorStore.getState().requestExternalContent(conflict.diskContent);
    setConflict(null);
    pushToast('已重新载入磁盘上的版本', 'info');
  };

  /** 方案二：保留我的改动，写回磁盘（覆盖外部改动） */
  const handleKeepMine = async () => {
    setBusy(true);
    try {
      await useEditorStore.getState().save();
      setConflict(null);
      pushToast('已保留你的版本并写入磁盘', 'success');
    } finally {
      setBusy(false);
    }
  };

  /** 方案三：把我的版本另存为一个新文件（两边都保住） */
  const handleSaveAs = async () => {
    setBusy(true);
    try {
      const destPath = await save({
        title: '把当前内容另存为',
        defaultPath: `${conflict.title}.md`,
        filters: [{ name: 'Markdown 文件', extensions: ['md'] }],
      });
      // 用户取消了对话框
      if (!destPath) {
        return;
      }
      // 【为什么不用 conflict.myContent】
      //   conflict.myContent 是**检测到冲突那一刻**的编辑框内容（快照）。
      //   对话框开着的时候用户可能又敲了几个字，
      //   那时用快照就等于把用户后来打的字丢掉——用当前 store 里的内容才对。
      //
      // 【为什么还要把 front-matter 拼回去】
      //   store 里的 content 只有正文，而"另存为"要写的是一个**完整的 Markdown 文件**。
      //   新文件如果少了元数据，被 NoteHub 打开时会被当成另一篇笔记（id 重新分配），
      //   书签和双链就都断了。所以把原来的 front-matter 原文带上。
      const { content, frontMatter } = useEditorStore.getState();
      const fullContent = joinFrontMatter(frontMatter, content);
      const written = await api.saveNoteAs(conflict.uid, fullContent, destPath);
      setConflict(null);
      pushToast(`已另存到 ${written}`, 'success');
    } catch (error) {
      pushToast(error instanceof Error ? error.message : '另存为失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal modal--confirm">
        <header className="modal__header">
          <span className="modal__title">
            <AlertTriangle size={15} className="modal__danger-icon" aria-hidden="true" />
            笔记已被外部修改
          </span>
        </header>

        <div className="modal__body">
          <div className="confirm-dialog__message">
            <p>
              <strong>{conflict.title}</strong> 在磁盘上被其它程序（可能是 VSCode）改过，
              而你这边也有<strong>没保存</strong>的改动。两边不一样，需要你决定保留哪一份。
            </p>
            <p className="conflict-dialog__hint">
              磁盘上的版本更新一些；你编辑框里的版本还没存盘。
            </p>
          </div>
        </div>

        <footer className="modal__footer">
          <button
            type="button"
            className="modal__button"
            onClick={handleReload}
            disabled={busy}
          >
            <RefreshCw size={13} aria-hidden="true" />
            重新载入
          </button>
          <button
            type="button"
            className="modal__button modal__button--danger"
            onClick={() => void handleKeepMine()}
            disabled={busy}
          >
            <Save size={13} aria-hidden="true" />
            保留我的（覆盖磁盘）
          </button>
          <button
            type="button"
            className="modal__button modal__button--primary"
            onClick={() => void handleSaveAs()}
            disabled={busy}
          >
            <FileDown size={13} aria-hidden="true" />
            另存为…
          </button>
        </footer>
      </div>
    </div>
  );
}
