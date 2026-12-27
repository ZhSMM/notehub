/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 前端入口文件。React 应用从这里"挂载"到 index.html 里的 <div id="root">。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - `createRoot` 是 React 18+ 的新 API（React 17 以前叫 ReactDOM.render）；
 * - `StrictMode` 会在开发模式下额外检查一些常见错误
 *   （比如忘记写 cleanup、副作用被写两次等），生产构建里不会有额外开销；
 * - 这里只做"挂载"这一件事，其它逻辑都在 App.tsx 里。
 * ============================================================================
 */

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
// 样式统一在这里引入，顺序即优先级：全局变量 → 目录树 → 编辑器 → 预览 → 代码高亮 → 命令面板 → 属性行
import './styles/global.css';
import './styles/tree.css';
import './styles/editor.css';
import './styles/preview.css';
import './styles/code.css';
import './styles/command.css';
import './styles/meta.css';

// 找到 index.html 里预留的挂载点
const container = document.getElementById('root');
if (!container) {
  // 找不到挂载点属于"白屏"级别的错误，直接抛出来比默默失败好排查
  throw new Error('找不到 #root 挂载点，index.html 可能被改坏了');
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
