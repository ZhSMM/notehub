/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 图片路径的**纯逻辑**：把 Markdown 里的 `![](assets/x.png)` 翻译成
 * 一个后端能处理的"库内相对路径"。
 *
 * 【初学者先看这里】为什么这段要单独抽成纯函数？
 *   因为路径解析最容易出错，而出错的后果是**安全漏洞**：
 *   `![](../../../Windows/System32/config/SAM)` 这种路径如果被放行，
 *   预览区就能读到库外的文件。所以这类逻辑必须能被单元测试反复验证，
 *   而不是埋在 React 组件里靠肉眼检查。
 *
 * 【术语】
 *   - **库内相对路径**：相对于笔记库根目录的路径，用正斜杠分隔，
 *     例如 `工作/assets/图 1.png`。
 *   - **笔记目录**：这篇笔记自己所在的目录，例如 `工作`（在库根下就是空）。
 *
 * 【为什么图片路径要相对于"笔记所在目录"】
 *   Markdown 里写的是 `assets/x.png`，这个路径是相对**当前笔记**的，
 *   就像 HTML 里的相对路径一样。笔记在 `工作/周报.md`，
 *   那 `assets/x.png` 指的就是 `工作/assets/x.png`。
 *   这样用户把整个文件夹搬到别的地方，图片引用不用改。
 * ============================================================================
 */

/** 一条图片引用的解析结果。 */
export type ImageRef =
  /** 不是本地图片（http/https/data: 等），原样交给浏览器处理。 */
  | { kind: 'external'; src: string }
  /** 是库内图片，已经解析成库内相对路径。 */
  | { kind: 'asset'; vaultRelPath: string }
  /** 路径不合法（比如想跳出笔记库），不该渲染成图片。 */
  | { kind: 'invalid'; reason: string };

/** 带协议的外链（http / https / data / mailto 等）。 */
const EXTERNAL_RE = /^[a-z][a-z0-9+.-]*:/i;

/**
 * 判断这是不是一个"外部链接"（浏览器自己能处理的）。
 *
 * @param src Markdown 里写的原始地址
 */
export function isExternalSrc(src: string): boolean {
  const trimmed = src.trim();
  if (trimmed === '') return false;
  // `//example.com/a.png` 是协议相对的 URL，也是外链
  if (trimmed.startsWith('//')) return true;
  return EXTERNAL_RE.test(trimmed);
}

/**
 * 把路径规范化：去掉开头的 `./`、合并重复的 `/`、解析 `.` 和 `..`。
 *
 * 【为什么要自己写】
 *   浏览器和 Node 都有现成的 URL 解析，但那些是给"完整 URL"用的，
 *   对"文件系统相对路径"语义不一样（比如 `a/../../b` 到底该指向哪，
 *   取决于起点在哪儿）。这里要的是**纯路径语义**，所以自己实现更可控。
 *
 * @param base 起点目录（库内相对路径，可能为空表示库根）
 * @param rel  相对路径
 * @returns 规范化后的路径；**如果中途越出了起点目录，返回 null**
 */
export function normalizeRelative(base: string, rel: string): string | null {
  const baseParts = base.split('/').filter((p) => p !== '' && p !== '.');
  const relParts = rel.split('/').filter((p) => p !== '' && p !== '.');

  const parts = [...baseParts];
  for (const part of relParts) {
    if (part === '..') {
      // 往上走一层；已经在库根了还往上 → 越界
      if (parts.length === 0) return null;
      parts.pop();
    } else {
      parts.push(part);
    }
  }
  return parts.join('/');
}

/**
 * 百分号解码：把 `%XX` 还原成原来的字符。
 *
 * 【为什么必须先解码】
 *   markdown-it 的 image 规则在**分词**时会对 src 调一次 `normalizeLink`，
 *   把中文和空格变成百分号编码：
 *     `assets/示例图.png` → `assets/%E7%A4%BA%E4%BE%8B%E5%9B%BE.png`
 *   如果我们在这之后再编码一次，就会变成 `%25E7...`（双重编码），文件找不到。
 *   所以流程必须是：**解码 → 解析路径 → 编码一次**。
 *
 * 【顺带堵掉一个坑】
 *   编码过的 `javascript%3Aalert(1)` 长得不像危险协议，
 *   markdown-it 的 `validateLink` 放它过关。
 *   如果我们**不解码**就直接当外链输出，浏览器就会把它当相对路径（无害）；
 *   但如果先解码再输出，就变成了真正的 `javascript:` 协议（有害）。
 *   所以解码之后**必须重新校验一次**协议。
 *
 * @param input 编码过的字符串
 */
export function percentDecode(input: string): string {
  const bytes = input.split('').map((ch) => ch.charCodeAt(0));
  const out: number[] = [];
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] === 0x25 /* % */ && i + 2 < bytes.length) {
      const hi = hexValue(bytes[i + 1]);
      const lo = hexValue(bytes[i + 2]);
      if (hi !== undefined && lo !== undefined) {
        out.push(hi * 16 + lo);
        i += 2;
        continue;
      }
    }
    out.push(bytes[i]);
  }
  // 逐个 code point 还原成字符（中文是 3 个字节，要一起转）
  let result = '';
  for (let i = 0; i < out.length; ) {
    const byte = out[i];
    let codePoint = byte;
    let size = 1;
    if (byte >= 0xf0) {
      codePoint = byte & 0x07;
      size = 4;
    } else if (byte >= 0xe0) {
      codePoint = byte & 0x0f;
      size = 3;
    } else if (byte >= 0xc0) {
      codePoint = byte & 0x1f;
      size = 2;
    }
    for (let k = 1; k < size && i + k < out.length; k += 1) {
      codePoint = (codePoint << 6) | (out[i + k] & 0x3f);
    }
    result += String.fromCodePoint(codePoint);
    i += size;
  }
  return result;
}

/** 十六进制字符转数值。 */
function hexValue(code: number): number | undefined {
  if (code >= 0x30 && code <= 0x39) return code - 0x30; // 0-9
  if (code >= 0x61 && code <= 0x66) return code - 0x61 + 10; // a-f
  if (code >= 0x41 && code <= 0x46) return code - 0x41 + 10; // A-F
  return undefined;
}

/**
 * 解析一条图片引用。
 *
 * @param src    Markdown 里写的原始地址（**可能是 markdown-it 编码过的**）
 * @param noteRelPath 当前笔记的库内相对路径，例如 `工作/周报.md`
 * @returns 解析结果
 */
export function resolveImageRef(src: string, noteRelPath: string): ImageRef {
  // 先把 markdown-it 的百分号编码还原（见 percentDecode 的注释）
  const trimmed = percentDecode(src.trim());

  if (trimmed === '') {
    return { kind: 'invalid', reason: '图片路径是空的' };
  }

  // 绝对路径（/开头 或 C:\ 开头）直接拒绝。
  //
  // 【为什么要放在"外链判定"之前】
  //   Windows 的盘符路径 `C:/Windows/x.png` 长得**像**一个 URL scheme
  //   （"C:" 后面有冒号），通用 URL 解析会把它当成外链。
  //   但它其实是本地绝对路径——要么指不到东西，要么是想读库外的文件。
  //   所以必须先判掉，否则盘符路径会绕过"库内路径"的全部检查。
  if (trimmed.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(trimmed)) {
    return { kind: 'invalid', reason: '不允许使用绝对路径' };
  }

  if (isExternalSrc(trimmed)) {
    return { kind: 'external', src: trimmed };
  }

  // 笔记所在目录 = 笔记路径去掉最后一段
  const noteDir = noteRelPath.includes('/')
    ? noteRelPath.slice(0, noteRelPath.lastIndexOf('/'))
    : '';
  const normalized = normalizeRelative(noteDir, trimmed);
  if (normalized === null) {
    return { kind: 'invalid', reason: '图片路径指向了笔记库之外' };
  }
  if (normalized === '') {
    return { kind: 'invalid', reason: '图片路径是空的' };
  }
  return { kind: 'asset', vaultRelPath: normalized };
}

/**
 * 把"库内相对路径"拼成后端协议能处理的 URL。
 *
 * 【协议 URL 的形状】
 *   `http://nhasset.localhost/工作/assets/图%201.png`
 *   - `nhasset.localhost` 是我们注册的自定义协议（后端 `asset_protocol.rs`）；
 *   - 后面的路径是**百分号编码**过的库内相对路径。
 *
 * 【为什么用 encodeURIComponent 逐段编码】
 *   路径里的 `/` 是**分隔符**必须保留，但每段里的空格、中文、`#`、`?` 都得编码，
 *   否则 `图 1.png` 里的空格会让 URL 断掉，`#` 还会被当成锚点。
 *   逐段编码正好满足这个要求。
 *
 * @param vaultRelPath 库内相对路径
 */
export function toAssetUrl(vaultRelPath: string): string {
  const encoded = vaultRelPath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `http://nhasset.localhost/${encoded}`;
}
