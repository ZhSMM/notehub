/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 底栏：路径面包屑 + 字数 + 保存状态 + 节点数。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - 面包屑用 `relPath` 切成几段（例如 "工作/前端/Tauri 笔记.md" → ["工作","前端","Tauri 笔记.md"]）。
 *   注意用的是 relPath 而不是 uid，因为面包屑是给人看的，路径更好懂；
 *   而所有"操作"都用 uid，因为路径会变（重命名/移动后）。
 * - 字数统计只算正文（剥掉 front-matter），不然 YAML 那些字段也会被算进去。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * 无。数据全部来自 store。
 * ============================================================================
 */

import { useMemo } from 'react';
import { useEditorStore, type SaveStatus } from '../../store/editorStore';
import { useTreeStore } from '../../store/treeStore';
import { useUiStore } from '../../store/uiStore';
import { stripFrontMatter } from '../preview/frontMatter';

/** 保存状态 → 显示文字 */
const SAVE_STATUS_TEXT: Record<SaveStatus, string> = {
  clean: '已保存',
  dirty: '未保存',
  saving: '保存中…',
  error: '保存失败',
};

export function StatusBar() {
  const uid = useEditorStore((state) => state.uid);
  const content = useEditorStore((state) => state.content);
  const status = useEditorStore((state) => state.status);
  const selectedUid = useTreeStore((state) => state.selectedUid);
  const selectedNode = useTreeStore((state) =>
    selectedUid ? state.nodes[selectedUid] : undefined,
  );
  const vaultInfo = useUiStore((state) => state.vaultInfo);

  // 面包屑：把相对路径按 "/" 切开
  const breadcrumb = useMemo(() => {
    if (!selectedNode) {
      return [] as string[];
    }
    return selectedNode.relPath.split('/').filter((part) => part.length > 0);
  }, [selectedNode]);

  // 字数：只统计正文里非空白的字符
  const wordCount = useMemo(() => {
    if (!uid) {
      return 0;
    }
    const body = stripFrontMatter(content);
    return body.replace(/\s+/g, '').length;
  }, [content, uid]);

  return (
    <footer className="status-bar">
      <div className="status-bar__breadcrumb" title={selectedNode?.relPath ?? ''}>
        {breadcrumb.length === 0 ? (
          <span className="status-bar__muted">未打开笔记</span>
        ) : (
          breadcrumb.map((part, index) => (
            <span key={`${part}-${index}`} className="status-bar__crumb">
              {index > 0 && <span className="status-bar__separator">/</span>}
              {part}
            </span>
          ))
        )}
      </div>

      <div className="status-bar__right">
        <span className="status-bar__item">{wordCount} 字</span>
        <span className="status-bar__item">UTF-8</span>
        <span className={`status-bar__item status-bar__item--${status}`}>
          {SAVE_STATUS_TEXT[status]}
        </span>
        <span className="status-bar__item">
          {vaultInfo ? `${vaultInfo.nodeCount} 个节点 / ${vaultInfo.noteCount} 篇笔记` : '—'}
        </span>
      </div>
    </footer>
  );
}
