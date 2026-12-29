/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 编辑器的"粘贴 / 拖拽图片"支持。
 *
 * 【初学者先看这里】CodeMirror 怎么拦截粘贴和拖拽？
 *   `EditorView.domEventHandlers({...})` 可以给 DOM 事件挂处理函数。
 *   处理函数返回 `true` 表示"这个事件我处理了"，
 *   CodeMirror 就不再执行它自己的默认行为。
 *
 *   关键点：处理函数必须是**同步**返回的（不能是 async），
 *   因为"要不要阻止默认行为"这个决定必须在事件处理的那一刻做出。
 *   所以真正耗时的活（读文件 → 调后端存盘 → 插入文本）要放到后台异步做，
 *   事件处理函数只负责"拦下来 + 记下位置"。
 *
 * 【完整流程】
 *   1. 用户粘贴 / 拖进来一张图；
 *   2. 从剪贴板 / 拖拽数据里挑出 `image/*` 的文件；
 *   3. 读成字节 → 调后端 `save_asset` → 存进笔记旁边的 `assets/` 目录；
 *   4. 后端返回相对路径（例如 `assets/图 1.png`）；
 *   5. 在光标处插入 `![](assets/图 1.png)`。
 *
 * 【为什么插入的是 Markdown 文本而不是"图片对象"】
 *   笔记是**纯 Markdown 文件**——这是本应用最核心的设计（见 DESIGN.md D1）。
 *   所以图片在文件里就是一行 Markdown 文本。
 *   好处是：用任何别的编辑器打开这个文件，图片照样在；
 *   往 Git 里提交也不会多出一堆二进制。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * save_asset(uid, fileName, bytes) —— 把图片存进笔记旁边的 assets/ 目录
 * ============================================================================
 */

import { EditorView } from '@codemirror/view';
import * as api from '../../api/client';
import { useEditorStore } from '../../store/editorStore';
import { useUiStore } from '../../store/uiStore';

/** 剪贴板图片的通用文件名（Chrome 粘贴截图时给的就是这个）。 */
const GENERIC_NAMES = new Set(['image', 'image.png', 'image.jpg', 'image.jpeg', '截图.png']);

/**
 * 从文件列表里挑出图片。
 */
function pickImages(files: FileList | null | undefined): File[] {
  if (!files) {
    return [];
  }
  return Array.from(files).filter((file) => file.type.startsWith('image/'));
}

/**
 * 给图片起个名字。
 *
 * 剪贴板截图的名字往往是 "image.png"，重名的话后端会自动加序号
 * （image.png → image-1.png），所以这里不用太纠结。
 * 但如果连名字都没有，就用时间戳起一个，好歹能认出是哪个。
 */
function pickFileName(file: File): string {
  const name = file.name.trim();
  if (name === '' || GENERIC_NAMES.has(name.toLowerCase())) {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    return `图片-${stamp}.png`;
  }
  return name;
}

/**
 * 把图片存进笔记库，并在 `pos` 处插入 Markdown 引用。
 *
 * @param files 图片文件
 * @param view  CodeMirror 视图
 * @param pos   插入位置
 */
async function insertImages(files: File[], view: EditorView, pos: number): Promise<void> {
  const uid = useEditorStore.getState().uid;
  const pushToast = useUiStore.getState().pushToast;

  if (!uid) {
    pushToast('先打开一篇笔记再插入图片', 'error');
    return;
  }

  const parts: string[] = [];
  for (const file of files) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const asset = await api.saveAsset(uid, pickFileName(file), bytes);
      parts.push(`![](${asset.relPath})`);
      pushToast(`已插入图片 ${asset.fileName}`, 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      pushToast(`图片插入失败：${message}`, 'error');
    }
  }

  if (parts.length === 0) {
    return;
  }

  const text = parts.join('\n');
  // 位置可能被前面的插入推走了，这里夹一下，别越界
  const at = Math.min(pos, view.state.doc.length);
  view.dispatch({
    changes: { from: at, to: at, insert: text },
    selection: { anchor: at + text.length },
  });
}

/**
 * 生成"粘贴 / 拖拽图片"的 CodeMirror 扩展。
 */
export function imageDropExtension() {
  return EditorView.domEventHandlers({
    paste: (event: ClipboardEvent, view: EditorView) => {
      const images = pickImages(event.clipboardData?.files);
      if (images.length === 0) {
        return false;
      }
      // 同步拦住默认行为：不然浏览器会把图片当成文件名塞进编辑器
      event.preventDefault();
      const pos = view.state.selection.main.from;
      void insertImages(images, view, pos);
      return true;
    },

    drop: (event: DragEvent, view: EditorView) => {
      const images = pickImages(event.dataTransfer?.files);
      if (images.length === 0) {
        return false;
      }
      event.preventDefault();
      // 拖到哪儿就插到哪儿（取不到位置就退回光标处）
      const coords = view.posAtCoords({ x: event.clientX, y: event.clientY });
      const pos = coords ?? view.state.selection.main.from;
      void insertImages(images, view, pos);
      return true;
    },
  });
}
