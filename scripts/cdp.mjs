/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * **开发/验收辅助脚本**，不属于应用运行时。
 *
 * 【它解决什么问题】
 *   Tauri 2 在 Windows 上用 WebView2 渲染界面。WebView2 支持通过环境变量
 *   `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=<端口>`
 *   打开 Chrome DevTools Protocol 端口。于是我们就能：
 *     1. 用 CDP 连进应用自己的 WebView；
 *     2. 用 Runtime.evaluate 执行 JS，读真实 DOM、点真实按钮；
 *     3. 用 Page.captureScreenshot 截应用窗口的真实画面。
 *   这条路**不需要后台桌面**（Computer Use 的 shadow desktop），
 *   适合做"无人值守的界面验收"。
 *
 * 【怎么用】
 *   node scripts/cdp.mjs <命令> [参数...]
 *   命令：
 *     targets              列出可调试的页面目标
 *     eval <js>            执行一段 JS 并打印结果（JSON）
 *     eval-file <文件>      从文件读 JS 再执行（避开 PowerShell 引号转义）
 *     shot <输出文件>      截图保存为 PNG
 *     type <毫秒> <文本>    模拟持续输入（造"外部修改冲突"场景用）
 *     key <组合键>          模拟按键，如 key ctrl+k / key Enter / key ArrowDown
 *     shell                交互模式：一次连接，连续执行 eval / shot
 *
 * 【前提】
 *   启动应用前设置环境变量：
 *     $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=9333'
 * ============================================================================
 */

import { readFileSync, writeFileSync } from 'node:fs';

const PORT = Number(process.env.CDP_PORT || 9333);

/**
 * 特殊键的 code / 虚拟键码。
 *
 * 普通的字母键可以直接按 `Key${大写}` 和 `charCodeAt` 算出来，
 * 但 Enter / 方向键这些不行，得查表。
 */
const KEY_SPECS = {
  Enter: { code: 'Enter', vk: 13 },
  Escape: { code: 'Escape', vk: 27 },
  Tab: { code: 'Tab', vk: 9 },
  Backspace: { code: 'Backspace', vk: 8 },
  ArrowDown: { code: 'ArrowDown', vk: 40 },
  ArrowUp: { code: 'ArrowUp', vk: 38 },
  ArrowLeft: { code: 'ArrowLeft', vk: 37 },
  ArrowRight: { code: 'ArrowRight', vk: 39 },
  Space: { code: 'Space', vk: 32 },
};

/** 修饰键位掩码（和 CDP 的 Input.dispatchKeyEvent 一致） */
const MODIFIER = { alt: 1, ctrl: 2, meta: 4, shift: 8 };

/** 把 "ctrl+k" 这样的字符串解析成 [键名, 修饰键掩码] */
function parseCombo(spec) {
  const parts = spec.split('+').map((p) => p.trim()).filter(Boolean);
  const key = parts.pop() ?? '';
  let modifiers = 0;
  for (const part of parts) {
    const bit = MODIFIER[part.toLowerCase()];
    if (bit === undefined) {
      throw new Error(`不认识的修饰键：${part}`);
    }
    modifiers |= bit;
  }
  return { key, modifiers };
}

/** 列出所有可调试目标（页面 / iframe / worker）。 */
async function listTargets() {
  const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
  const targets = await res.json();
  return targets.map((t) => ({
    type: t.type,
    title: t.title,
    url: t.url,
    ws: t.webSocketDebuggerUrl,
  }));
}

/** 找到应用主页面（type = page 且不是 devtools 之类）。 */
async function findPageTarget() {
  const targets = await listTargets();
  const page = targets.find((t) => t.type === 'page' && t.ws);
  if (!page) {
    throw new Error(
      `没找到可调试的页面目标。已列出：\n${JSON.stringify(targets, null, 2)}`,
    );
  }
  return page;
}

/**
 * 极简 CDP 客户端：连上 WebSocket，按 id 发命令、按 id 收结果。
 *
 * 【为什么自己写而不用 puppeteer】
 *   puppeteer 要下载 Chromium、装一堆依赖；这里只需要 Node 22+ 自带的
 *   全局 WebSocket，一个文件、零依赖，够用。
 */
class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) {
          reject(new Error(`${msg.error.message} (${JSON.stringify(msg.error.data ?? '')})`));
        } else {
          resolve(msg.result);
        }
      }
    });
  }

  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', () => reject(new Error(`连不上 ${url}`)), { once: true });
    });
    return new Cdp(ws);
  }

  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`${method} 超时`));
        }
      }, 30000);
    });
  }

  /** 执行 JS，返回值（自动 await 异步结果）。 */
  async eval(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      const ex = result.exceptionDetails;
      throw new Error(ex.exception?.description ?? ex.text);
    }
    return result.result.value;
  }

  /**
   * 模拟真实键盘输入。
   *
   * 【为什么用 Input.insertText 而不是直接改 DOM】
   *   CodeMirror 6 靠 DOM 观察器读取真实的输入事件来更新文档状态。
   *   直接改 `.cm-content` 的 textContent 不会被它察觉（文档状态不会变）。
   *   `Input.insertText` 走的是浏览器自己的输入管线，等价于中文输入法上屏。
   */
  async insertText(text) {
    await this.send('Input.insertText', { text });
  }

  /** 截图（PNG base64）。 */
  async screenshot() {
    const res = await this.send('Page.captureScreenshot', { format: 'png' });
    return res.data;
  }

  /**
   * 模拟一次按键（可带组合键）。
   *
   * 【为什么需要它】
   *   `Input.insertText` 只能"插入文字"，按不出 Ctrl+K 这种快捷键。
   *   而快捷键正是我们要验的东西（比如命令面板的 Ctrl+K）。
   *   所以这里用 `Input.dispatchKeyEvent` 发真正的键盘事件：
   *   必须**先 keyDown 再 keyUp**，只发 keyDown 的话
   *   浏览器的快捷键处理（比如 preventDefault）不会完整走一遍。
   *
   * @param key 键名（'k' / 'Enter' / 'ArrowDown' / 'Escape' …）
   * @param modifiers 位掩码：Alt=1 Ctrl=2 Meta=4 Shift=8
   */
  async pressKey(key, modifiers = 0) {
    const spec = KEY_SPECS[key] ?? { code: `Key${key.toUpperCase()}`, vk: key.toUpperCase().charCodeAt(0) };
    const base = {
      modifiers,
      key,
      code: spec.code,
      windowsVirtualKeyCode: spec.vk,
      nativeVirtualKeyCode: spec.vk,
    };
    await this.send('Input.dispatchKeyEvent', { ...base, type: 'keyDown' });
    await this.send('Input.dispatchKeyEvent', { ...base, type: 'keyUp' });
  }

  /** 按下并回车（组合键场景常用） */
  async pressCombo(key, modifiers = 0) {
    await this.pressKey(key, modifiers);
  }

  close() {
    this.ws.close();
  }
}

/** 打开页面目标并跑一个回调。 */
async function withPage(fn) {
  const target = await findPageTarget();
  const cdp = await Cdp.connect(target.ws);
  try {
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    return await fn(cdp);
  } finally {
    cdp.close();
  }
}

/* ============================================================================
 *  命令行入口
 * ==========================================================================*/

const [, , cmd, ...rest] = process.argv;

if (cmd === 'targets') {
  console.log(JSON.stringify(await listTargets(), null, 2));
} else if (cmd === 'eval') {
  const out = await withPage((cdp) => cdp.eval(rest.join(' ')));
  console.log(typeof out === 'string' ? out : JSON.stringify(out, null, 2));
} else if (cmd === 'eval-file') {
  // 从文件读 JS 再执行：避开 PowerShell 的引号转义地狱
  const file = rest[0];
  const code = readFileSync(file, 'utf-8');
  const out = await withPage((cdp) => cdp.eval(code));
  console.log(typeof out === 'string' ? out : JSON.stringify(out, null, 2));
} else if (cmd === 'shot') {
  const file = rest[0] || 'screenshot.png';
  const data = await withPage((cdp) => cdp.screenshot());
  writeFileSync(file, Buffer.from(data, 'base64'));
  console.log(`已保存 ${file}`);
} else if (cmd === 'type') {
  // 模拟持续输入：type <毫秒> <文本>
  // 用途：造"外部修改冲突"场景时，要让编辑器一直处于 dirty 状态
  //（自动保存是 800ms 防抖，持续输入会一直把它推后）
  const duration = Number(rest[0] || 3000);
  const text = rest[1] ?? '改';
  const step = 120;
  let count = 0;
  await withPage(async (cdp) => {
    // 先把焦点放到编辑器里
    await cdp.eval(
      `(() => { const el = document.querySelector('.cm-content'); if (el) { el.focus(); return true; } return false; })()`,
    );
    const t0 = Date.now();
    while (Date.now() - t0 < duration) {
      await cdp.insertText(text);
      count += 1;
      await new Promise((r) => setTimeout(r, step));
    }
  });
  console.log(`已输入 ${count} 次`);
} else if (cmd === 'key') {
  // 模拟按键：key <组合键>   例如 key ctrl+k / key Enter / key ArrowDown
  const spec = rest.join(' ') || '';
  const { key, modifiers } = parseCombo(spec);
  await withPage(async (cdp) => {
    await cdp.pressKey(key, modifiers);
  });
  console.log(`已按下 ${spec}`);
} else if (cmd === 'wheel') {
  // 模拟真实滚轮：wheel <x> <y> <deltaY>
  //
  // 【为什么单独加这个命令】
  //   直接改 `element.scrollTop` 再手工派发 scroll 事件，事件是**合成**的（isTrusted=false），
  //   CodeMirror 6 的视口更新依赖真实滚轮触发的测量（measure），
  //   用合成事件常常量到过期的视口信息，验收结论会失真。
  //   走 Input.dispatchMouseEvent 的 mouseWheel 才是浏览器真实输入管线。
  const x = Number(rest[0] || 0);
  const y = Number(rest[1] || 0);
  const deltaY = Number(rest[2] || -300);
  await withPage(async (cdp) => {
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x,
      y,
      deltaX: 0,
      deltaY,
      pointerType: 'mouse',
    });
  });
  console.log(`已滚轮 (${x}, ${y}) deltaY=${deltaY}`);
} else if (cmd === 'shell') {
  // 交互模式：保持同一条连接，省掉反复握手
  const target = await findPageTarget();
  const cdp = await Cdp.connect(target.ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  console.log('已连接。输入 js:<表达式> 或 shot:<文件名>，Ctrl+C 退出。');
  const readline = await import('node:readline');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  for await (const line of rl) {
    const text = line.trim();
    if (!text) continue;
    try {
      if (text.startsWith('shot:')) {
        const file = text.slice(5).trim() || 'screenshot.png';
        const data = await cdp.screenshot();
        writeFileSync(file, Buffer.from(data, 'base64'));
        console.log(`已保存 ${file}`);
      } else if (text.startsWith('js:')) {
        const out = await cdp.eval(text.slice(3));
        console.log(typeof out === 'string' ? out : JSON.stringify(out, null, 2));
      } else {
        console.log('用法：js:<表达式> 或 shot:<文件名>');
      }
    } catch (e) {
      console.log(`错误：${e.message}`);
    }
  }
  cdp.close();
} else {
  console.log('用法：node scripts/cdp.mjs <targets|eval|shot|shell> [参数]');
  process.exitCode = 1;
}
