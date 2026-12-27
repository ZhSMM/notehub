/**
 * 验收脚本 D：核心场景——**编辑时光标不能跳到页首**。
 *
 * 【在架构中的位置】开发/验收辅助脚本，不属于应用运行时。
 *
 * 【验的是什么】
 *   复现老 bug 的触发链路：
 *     用户在正文中间打字 → 停止输入 800ms → 自动保存 → 后端把 `updated:` 写进
 *     front-matter → 磁盘内容 ≠ 前端记录的「已保存内容」→ 老代码误判为「外部改动」
 *     → 静默重新载入 → 编辑器整篇替换 + 光标被置回 anchor 0 → **光标跳到页首**
 *
 *   现在前端的「已保存内容」只存**正文**，自动保存只改 front-matter 的 `updated:`，
 *   正文没变 → 不会误判 → 不会静默重载 → 光标不动。
 *
 * 【怎么判定】
 *   1. 把光标放到正文中间（"第二行正文。" 末尾）；
 *   2. 用浏览器原生输入管线插字（等价于中文输入法上屏，CodeMirror 能收到）；
 *   3. 等 2.5 秒（> 800ms 防抖 + 写盘时间）；
 *   4. 再读光标位置 —— 必须还在原处，不能变成 0。
 */
(async () => {
  // 【为什么要包一层 IIFE】
  //   CDP 的 Runtime.evaluate 是在页面**全局作用域**里跑的，
  //   顶层 `const` 会变成全局词法绑定并一直活着，
  //   下一次 eval 再声明同名常量就会报 "Identifier 'sleep' has already been declared"。
  //   包进函数作用域就只活这一次。
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = {};
  const cm = document.querySelector('.cm-content');
  if (!cm || !cm.cmTile) {
    return JSON.stringify({ error: '拿不到 CodeMirror 视图' });
  }
  const view = cm.cmTile.view;

  const docBefore = view.state.doc.toString();
  const marker = '第二行正文。';
  const pos = docBefore.lastIndexOf(marker) + marker.length;
  out.docBefore = docBefore;
  out.targetPos = pos;

  // ---- 1. 把光标放到正文中间 ----
  view.focus();
  view.dispatch({ selection: { anchor: pos, head: pos } });
  await sleep(80);
  out.selPlaced = {
    anchor: view.state.selection.main.anchor,
    head: view.state.selection.main.head,
  };

  // ---- 2. 真·打字（走浏览器原生输入管线，CodeMirror 的 updateListener 会收到）----
  cm.focus();
  const ok = document.execCommand('insertText', false, '【验收】');
  out.execCommandInsertText = ok;
  await sleep(150);
  out.docAfterType = view.state.doc.toString();
  out.selAfterType = {
    anchor: view.state.selection.main.anchor,
    head: view.state.selection.main.head,
  };
  out.statusAfterType = document.querySelector('.status-bar')?.textContent || '';

  // ---- 3. 等自动保存落盘（800ms 防抖 + 写盘 + 文件监听回传）----
  await sleep(2500);
  out.selAfterSave = {
    anchor: view.state.selection.main.anchor,
    head: view.state.selection.main.head,
  };
  out.docAfterSave = view.state.doc.toString();
  out.statusAfterSave = document.querySelector('.status-bar')?.textContent || '';

  // ---- 4. 判定 ----
  out.VERDICT_cursorNotJumped =
    out.selAfterSave.anchor === pos + '【验收】'.length && out.selAfterSave.anchor > 0;
  // 文档没被静默重载（内容只多了我们插入的那几个字）
  out.VERDICT_noSilentReload =
    out.docAfterSave === out.docBefore.replace(marker, marker + '【验收】');
  // 编辑器里依然没有 front-matter
  out.VERDICT_stillNoFrontMatter = !/custom_field|^---$/m.test(out.docAfterSave);

  return JSON.stringify(out, null, 2);
})()
