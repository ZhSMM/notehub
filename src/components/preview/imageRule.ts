/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 图片渲染规则：把 Markdown 里的 `![说明](assets/x.png)` 渲染成能显示的图片。
 *
 * 【初学者先看这里】为什么图片要单独写规则？
 *   markdown-it 默认的 image 规则只是把 `src` 原样塞进 `<img src="...">`。
 *   但我们笔记里的图片写的是**相对路径**（`assets/x.png`），
 *   预览区跑在 WebView 里，它不认识"笔记库里的相对路径"：
 *   浏览器会把它当成 `http://tauri.localhost/assets/x.png` 去请求，必然 404。
 *
 *   所以我们要自己处理：
 *   1. 相对路径 → 解析成"库内相对路径" → 拼成后端自定义协议的 URL；
 *   2. 越界的路径（`../../etc/passwd`）→ 拒绝，并给出可见的提示；
 *   3. 外链（http/https）→ 原样交给浏览器。
 *
 * 【安全】
 *   - 路径越界的判断在**前端**做一遍（快速失败 + 给用户看提示），
 *     后端的协议处理里还会**再做一遍**（权威判断，见后端 `asset_protocol.rs`）。
 *     两道关卡是故意的：前端这道是为了让用户知道"为什么显示不出来"，
 *     后端那道才是真正的安全边界。
 *   - 外链要走 markdown-it 自带的 `validateLink`，
 *     它会挡掉 `javascript:`、`vbscript:`、`file:` 这类危险协议。
 *     （其实**分词器**那一步就已经先挡了一道：写着 `![x](javascript:...)`
 *     的段落根本不会生成 image token，整段按普通文字输出。
 *     这里的 `validateLink` 是第二道保险。）
 * ============================================================================
 */

import type MarkdownIt from 'markdown-it';
import { resolveImageRef, toAssetUrl } from '../../lib/assetPath.ts';

/**
 * 渲染图片时需要的上下文。
 *
 * 【为什么是"函数"而不是"值"】
 *   渲染器实例是全局唯一的（只创建一次），但当前打开的笔记会变。
 *   传函数进去，渲染的时候再问一次"现在是哪篇笔记"，就不用重建渲染器。
 */
export interface ImageContext {
  /** 当前笔记的**库内相对路径**，例如 "工作/周报.md"。 */
  noteRelPath: string;
}

/**
 * 安装图片渲染规则。
 *
 * @param md         markdown-it 实例
 * @param getContext 用来取"当前笔记在哪"的函数
 */
export function installImageRenderer(
  md: MarkdownIt,
  getContext: () => ImageContext,
): void {
  md.renderer.rules.image = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    const src = token.attrGet('src') ?? '';
    // alt 文字：用 markdown-it 自带的方法把子 token 拍平成纯文本
    const alt = self.renderInlineAsText(token.children ?? [], options, env);
    const title = token.attrGet('title');

    const titleAttr = title ? ` title="${md.utils.escapeHtml(title)}"` : '';
    const altAttr = ` alt="${md.utils.escapeHtml(alt)}"`;

    const ref = resolveImageRef(src, getContext().noteRelPath);

    switch (ref.kind) {
      case 'external': {
        // 外链也要过 markdown-it 的链接校验（挡 javascript: 这类协议）
        if (!md.validateLink(ref.src)) {
          return renderBroken(md, '图片地址不安全，已拒绝显示', src);
        }
        return `<img src="${md.utils.escapeHtml(ref.src)}"${altAttr}${titleAttr} loading="lazy">`;
      }
      case 'asset': {
        const url = toAssetUrl(ref.vaultRelPath);
        return `<img src="${md.utils.escapeHtml(url)}"${altAttr}${titleAttr} loading="lazy" class="note-image">`;
      }
      default:
        // 路径不合法：给一条**看得见**的提示，而不是留一个碎图图标
        return renderBroken(md, ref.reason, src);
    }
  };
}

/**
 * 渲染"图片显示不出来"的提示块。
 *
 * @param md      markdown-it 实例
 * @param reason  出错原因（简短）
 * @param src     用户写的原始地址（方便用户知道该改哪一处）
 *
 * 【为什么不干脆什么都不渲染】
 *   静默失败最让人困惑：用户以为自己插了图，结果预览里什么都没有，
 *   根本不知道是路径写错了还是文件丢了。
 */
function renderBroken(md: MarkdownIt, reason: string, src: string): string {
  const message = `${reason}（${src}）`;
  return (
    `<span class="note-image-broken" title="${md.utils.escapeHtml(message)}">` +
    `🖼 图片显示不出来：${md.utils.escapeHtml(message)}` +
    `</span>`
  );
}
