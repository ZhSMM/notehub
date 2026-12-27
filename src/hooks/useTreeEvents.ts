/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 订阅后端广播的 `tree-changed` 事件。
 *
 * 为什么需要它？
 *   树的变化不只来自本窗口的用户操作，还可能来自：
 *   - 用户在别的程序（VSCode）里新建/删除/重命名了文件；
 *   - 后端自己完成了重建索引；
 *   - 其它窗口的 NoteHub。
 *   后端每次改完树都会广播这个事件，前端收到后重新拉取**当前展开的部分**即可。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - `listen()` 返回一个"取消订阅"函数，必须在组件卸载时调用，
 *   否则每挂载一次就多一个监听器，事件会被处理很多次（典型的内存泄漏）。
 * - 这里用 `disposed` 标记处理"组件已经卸载但监听 promise 才刚 resolve"的竞态。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * 事件：tree-changed，载荷 { uids: string[] }
 * 命令：get_tree(parentUid)（重新拉取用，由 treeStore 内部调用）
 *       list_tags()（标签刷新，由 tagStore 内部调用）
 *       list_note_titles()（双链标题表刷新，由 wikilinkStore 内部调用）
 *       get_vault_info()（节点/笔记计数刷新，由本文件直接调用）
 * ============================================================================
 */

import { useEffect } from 'react';
import { getVaultInfo, onTreeChanged } from '../api/client';
import { useTagStore } from '../store/tagStore';
import { useTreeStore } from '../store/treeStore';
import { useUiStore } from '../store/uiStore';
import { useWikilinkStore } from '../store/wikilinkStore';

export function useTreeEvents(): void {
  const refreshExpanded = useTreeStore((state) => state.refreshExpanded);
  const refreshTags = useTagStore((state) => state.refreshTags);
  const refreshWikilinks = useWikilinkStore((state) => state.refresh);
  const setVaultInfo = useUiStore((state) => state.setVaultInfo);

  useEffect(() => {
    // 组件卸载后就不该再刷新了
    let disposed = false;
    let unlisten: (() => void) | undefined;

    onTreeChanged(() => {
      // 收到事件 → 重新拉取根层级 + 已展开的文件夹
      void refreshExpanded();
      // 标签是从节点的 front-matter 统计出来的，节点变了标签也可能变
      void refreshTags();
      // 双链标题表同理：新建/改名笔记后，[[标题]] 的解析结果会变
      void refreshWikilinks();
      // 状态栏右上角的「N 个节点 / M 篇笔记」也是派生数据：
      // 任何新增/删除/移动都会让它过期，所以这里顺手刷新一次。
      // （之前只在"重建索引"后刷新，导致建完笔记计数还是旧的。）
      void getVaultInfo()
        .then((info) => {
          if (!disposed && info) {
            setVaultInfo(info);
          }
        })
        .catch(() => {
          // 拿不到就保持旧值，不打扰用户
        });
    })
      .then((stop) => {
        if (disposed) {
          // 组件已经卸载了，订阅刚建立成功，立刻取消掉
          stop();
        } else {
          unlisten = stop;
        }
      })
      .catch((error: unknown) => {
        // 在浏览器里直接打开 Vite 页面（没有 Tauri 运行时）时会走到这里，
        // 属于预期情况，打印一行日志帮助排查即可，不影响使用
        console.warn('无法订阅 tree-changed 事件：', error);
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [refreshExpanded, refreshTags, refreshWikilinks, setVaultInfo]);
}
