/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 检测"当前打开的笔记在磁盘上被外部改了"，并决定要不要打扰用户。
 *
 * 【要解决的危险】
 *   用户在 VSCode 里改了笔记 A，同时在 NoteHub 里也改了笔记 A（还没保存）。
 *   两份改动不一样，这时候**任何一边直接覆盖另一边都会丢数据**。
 *   设计文档 R4 把这条列为"必须弹窗、绝不静默覆盖"的红线。
 *
 * 【怎么发现】
 *   后端的文件监听器发现磁盘有变化后，会重新扫描并广播 `tree-changed`。
 *   收到这个事件时，我们把**当前打开的那篇笔记**重新读一遍，跟内存里的比：
 *
 *     磁盘正文 === 已保存正文
 *         → 没有外部改动。（这也包括"应用自己刚保存完"的情况——
 *           自动保存写盘 → 监听器触发 → 磁盘正文正好等于我们保存的那份。）
 *
 *     磁盘正文 !== 已保存正文，且 编辑器正文 === 已保存正文
 *         → 外部改了，但**用户没有未保存的改动** → 静默重新载入。
 *           这时覆盖不了任何人的劳动成果，所以不用打扰用户。
 *
 *     磁盘正文 !== 已保存正文，且 编辑器正文 !== 已保存正文
 *         → **两边都改过了** → 冲突！弹对话框让用户选。
 *
 * 【为什么比的是"正文"而不是"完整原文"】
 *   自动保存时后端会更新 front-matter 里的 `updated:` 时间戳，
 *   磁盘上的完整原文因此和编辑器里的**必然不一样**。
 *   拿完整原文去比，每次自动保存都会被误判成"外部改动" →
 *   静默重新载入 → **光标跳到页首**。只比正文就没有这个误判。
 *
 * 【为什么要"先订阅再比较"】
 *   见 `App.tsx` 的启动流程注释：顺序反了会漏事件。
 *   这里也一样——比较的对象必须是最新的，所以每次都在回调里现取，
 *   不能用闭包里捕获的旧值。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * read_note(uid) —— 重新读磁盘上的内容
 * 事件：tree-changed
 * ============================================================================
 */

import { useEffect } from 'react';
import { onTreeChanged } from '../api/client';
import * as api from '../api/client';
import { parseFrontMatter } from '../components/preview/frontMatter';
import { useEditorStore } from '../store/editorStore';
import { useUiStore } from '../store/uiStore';

export function useExternalChangeWatch(): void {
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;

    onTreeChanged(() => {
      const state = useEditorStore.getState();
      const uid = state.uid;
      // 没打开任何笔记 → 没有冲突可言
      if (!uid) {
        return;
      }

      void api
        .readNote(uid)
        .then((note) => {
          if (disposed) {
            return;
          }
          // 读取期间用户可能已经切到别的笔记了
          const now = useEditorStore.getState();
          if (now.uid !== uid) {
            return;
          }

          // 【比较的是正文，不是完整原文】
          //   这一步很关键：自动保存时后端会更新 front-matter 里的 `updated:` 时间戳，
          //   磁盘上的**完整原文**因此和编辑器里的不一样。
          //   如果拿完整原文去比，每次自动保存都会被误判成"外部改动" →
          //   静默重新载入 → **光标跳到页首**。
          //   只比正文就没有这个误判：用户改的是正文，元数据的变动不算"外部改动"。
          const diskBody = parseFrontMatter(note.content).body;

          // 磁盘上的正文和我们最后保存的一致 → 没有外部改动
          if (diskBody === now.savedContent) {
            return;
          }

          // 编辑器是干净的 → 外部改动不会覆盖掉用户任何东西 → 静默重新载入
          if (now.content === now.savedContent) {
            now.requestExternalContent(diskBody);
            return;
          }

          // 两边都改过了 → 冲突，交给用户决定
          useUiStore.getState().setConflict({
            uid,
            title: note.title,
            diskContent: diskBody,
            myContent: now.content,
          });
        })
        .catch(() => {
          // 读不到就当没变化（可能是文件刚被删了），不打扰用户
        });
    })
      .then((stop) => {
        if (disposed) {
          stop();
        } else {
          unlisten = stop;
        }
      })
      .catch(() => {
        // 浏览器里直接开 Vite 页面时没有 Tauri 运行时，属于预期情况
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
}
