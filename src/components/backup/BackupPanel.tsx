/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 导入 / 导出面板：顶栏「导入 / 导出」按钮打开的浮层。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - 导出：先用系统"另存为"对话框拿到目标路径，再把路径交给后端写入。
 *   （后端不弹对话框，保持后端无状态——这是 DESIGN.md 里"后端只管做事"的原则。）
 * - 导入：用系统"打开文件"对话框拿到文件列表，再调 import_files。
 * - 导入的目标目录：优先用当前选中的文件夹，没选文件夹就导入到库根（targetUid = null）。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * export_nodes(uids, format, destPath) —— 导出，返回实际写入的路径
 * import_files(paths, targetUid) —— 导入，返回导入报告
 * ============================================================================
 */

import { useState } from 'react';
import { open, save } from '@tauri-apps/plugin-dialog';
import { Download, FileText, FolderTree, Upload, X } from 'lucide-react';
import * as api from '../../api/client';
import { useEditorStore } from '../../store/editorStore';
import { useTreeStore, ROOT_KEY } from '../../store/treeStore';
import { useUiStore } from '../../store/uiStore';

/**
 * 把标题变成一个能当文件名的字符串。
 *
 * 为什么前端也要做一遍？
 *   Windows 的文件名不允许 \ / : * ? " < > | 这些字符。
 *   后端导出时也会清洗文件名，但"另存为"对话框里的**默认文件名**
 *   是前端给的，这里先洗一遍，用户看到的就是个合法的名字。
 */
function toSafeFileName(title: string): string {
  const cleaned = title.replace(/[\\/:*?"<>|]/g, '-').trim();
  return cleaned || 'notehub';
}

export function BackupPanel() {
  const isOpen = useUiStore((state) => state.isBackupOpen);
  const setBackupOpen = useUiStore((state) => state.setBackupOpen);
  const vaultInfo = useUiStore((state) => state.vaultInfo);
  const pushToast = useUiStore((state) => state.pushToast);

  const [isBusy, setIsBusy] = useState(false);

  if (!isOpen) {
    return null;
  }

  /** 当前打开的笔记（导出 .md 用） */
  const getCurrentNote = () => {
    const uid = useEditorStore.getState().uid;
    if (!uid) {
      return null;
    }
    return useTreeStore.getState().nodes[uid] ?? null;
  };

  /** 当前选中的文件夹（导出子树 / 导入目标用） */
  const getSelectedFolder = () => {
    const { selectedUid, nodes } = useTreeStore.getState();
    if (!selectedUid) {
      return null;
    }
    const node = nodes[selectedUid];
    return node && node.kind === 0 ? node : null;
  };

  /**
   * 导出。
   *
   * @param uids 要导出的节点
   * @param format md / zip
   * @param defaultName 默认文件名（不带扩展名）
   * @param extension 扩展名（不带点）
   */
  const handleExport = async (
    uids: string[],
    format: 'md' | 'zip',
    defaultName: string,
    extension: string,
  ) => {
    try {
      // 先弹"另存为"对话框，用户取消就什么都不做
      const destPath = await save({
        title: format === 'md' ? '导出笔记' : '导出压缩包',
        defaultPath: `${toSafeFileName(defaultName)}.${extension}`,
        filters: [
          format === 'md'
            ? { name: 'Markdown 文件', extensions: ['md'] }
            : { name: 'ZIP 压缩包', extensions: ['zip'] },
        ],
      });
      if (!destPath) {
        return;
      }

      const written = await api.exportNodes(uids, format, destPath);
      pushToast(`已导出到 ${written}`, 'success');
    } catch (error) {
      pushToast(error instanceof Error ? error.message : '导出失败', 'error');
    }
  };

  /** 导出整库：把所有根层级节点传过去（后端不接受空列表） */
  const handleExportVault = async () => {
    const rootUids = useTreeStore.getState().childIds[ROOT_KEY] ?? [];
    if (rootUids.length === 0) {
      pushToast('这个库还是空的，没什么可导出的', 'info');
      return;
    }
    await handleExport(rootUids, 'zip', vaultInfo?.name ?? 'notehub', 'zip');
  };

  /** 导入文件 */
  const handleImport = async () => {
    try {
      const picked = await open({
        title: '选择要导入的文件',
        multiple: true,
        filters: [{ name: '笔记文件', extensions: ['md', 'zip'] }],
      });
      // 用户取消了
      if (!picked) {
        return;
      }
      // multiple: true 时返回数组，但类型上还是 string | string[] | null，这里收窄一下
      const paths = Array.isArray(picked) ? picked : [picked];
      if (paths.length === 0) {
        return;
      }

      setIsBusy(true);
      // 导入到当前选中的文件夹；没选文件夹就导入到库根（null）
      const targetUid = getSelectedFolder()?.uid ?? null;
      const report = await api.importFiles(paths, targetUid);

      // 导入之后树变了 → 刷新一下
      await useTreeStore.getState().refreshExpanded();

      const parts = [`导入 ${report.imported} 个文件`];
      if (report.renamed > 0) {
        parts.push(`其中 ${report.renamed} 个因 id 冲突重新分配了 id`);
      }
      if (report.skipped > 0) {
        parts.push(`跳过 ${report.skipped} 个`);
      }
      pushToast(parts.join('，'), report.errors.length > 0 ? 'error' : 'success');

      // 有错误的话，把错误明细也弹出来（最多 3 条，避免刷屏）
      for (const message of report.errors.slice(0, 3)) {
        pushToast(message, 'error');
      }
    } catch (error) {
      pushToast(error instanceof Error ? error.message : '导入失败', 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const currentNote = getCurrentNote();
  const selectedFolder = getSelectedFolder();

  return (
    <div className="modal-backdrop" onClick={() => setBackupOpen(false)}>
      <div className="modal" onClick={(event) => event.stopPropagation()}>
        <header className="modal__header">
          <span className="modal__title">
            <Download size={15} aria-hidden="true" />
            导入 / 导出
          </span>
          <button
            type="button"
            className="modal__close"
            title="关闭"
            onClick={() => setBackupOpen(false)}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </header>

        <div className="modal__body">
          <section className="backup-group">
            <h3 className="backup-group__title">导出</h3>
            <button
              type="button"
              className="backup-item"
              disabled={!currentNote}
              title={currentNote ? `导出「${currentNote.title}」` : '请先打开一篇笔记'}
              onClick={() => {
                if (currentNote) {
                  void handleExport([currentNote.uid], 'md', currentNote.title || '笔记', 'md');
                }
              }}
            >
              <FileText size={14} aria-hidden="true" />
              <span className="backup-item__label">当前笔记（.md）</span>
              <span className="backup-item__hint">原样保留 front-matter</span>
            </button>

            <button
              type="button"
              className="backup-item"
              disabled={!selectedFolder}
              title={selectedFolder ? `导出「${selectedFolder.title}」子树` : '请先在目录树里选中一个文件夹'}
              onClick={() => {
                if (selectedFolder) {
                  void handleExport(
                    [selectedFolder.uid],
                    'zip',
                    selectedFolder.title || '子树',
                    'zip',
                  );
                }
              }}
            >
              <FolderTree size={14} aria-hidden="true" />
              <span className="backup-item__label">当前文件夹（.zip）</span>
              <span className="backup-item__hint">保留目录结构</span>
            </button>

            <button
              type="button"
              className="backup-item"
              title="把整个笔记库打包导出"
              onClick={() => void handleExportVault()}
            >
              <Download size={14} aria-hidden="true" />
              <span className="backup-item__label">整个笔记库（.zip）</span>
              <span className="backup-item__hint">{vaultInfo?.name ?? '当前库'}</span>
            </button>
          </section>

          <section className="backup-group">
            <h3 className="backup-group__title">导入</h3>
            <button
              type="button"
              className="backup-item"
              disabled={isBusy}
              title={
                selectedFolder
                  ? `导入到「${selectedFolder.title}」`
                  : '导入到库根层级（选中文件夹可以导入到指定目录）'
              }
              onClick={() => void handleImport()}
            >
              <Upload size={14} aria-hidden="true" />
              <span className="backup-item__label">
                {isBusy ? '导入中…' : '导入文件（.md / .zip）'}
              </span>
              <span className="backup-item__hint">
                {selectedFolder ? `导入到「${selectedFolder.title}」` : '导入到库根'}
              </span>
            </button>
          </section>
        </div>
      </div>
    </div>
  );
}
