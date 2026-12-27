import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Vite 配置
 * ---------------------------------------------------------------------------
 * 这个文件只在「开发模式」和「打包模式」下起作用，Tauri 本身不读取它。
 *
 * 几个关键点（都是被后端 / Tauri 的约定逼出来的，不是个人偏好）：
 *
 * 1. `server.port = 1420` + `strictPort: true`
 *    后端 `src-tauri/tauri.conf.json` 里写死了 `"devUrl": "http://localhost:1420"`。
 *    如果 Vite 端口被占用后自动跳到 1421，Tauri 的窗口就会白屏。
 *    `strictPort` 让端口被占用时直接报错，而不是偷偷换端口——让问题早暴露。
 *
 * 2. `server.watch.ignored`
 *    Rust 后端目录 `src-tauri/` 里会有大量文件变动（target/ 编译产物变动极其频繁）。
 *    如果 Vite 监听了它，每次 `cargo build` 都会触发一次无意义的 HMR 全量检查，
 *    白白吃掉 CPU。这里显式忽略掉。
 *
 * 3. `build.target = 'chrome105'`
 *    Windows 版 Tauri 用系统自带的 WebView2（Chromium 内核）。WebView2 的版本由
 *    用户系统决定，可能比较老，所以把产物降级到 chrome105 能保证在没有最新
 *    WebView2 的机器上也能正常跑（主要是避免使用过新的 JS/CSS 语法）。
 */
export default defineConfig({
  plugins: [react()],

  // 显式关闭清屏，避免 Tauri dev 的终端日志被 vite 的清屏刷掉
  clearScreen: false,

  server: {
    port: 1420,
    strictPort: true,
    watch: {
      // Rust 侧目录变动不触发前端热更新
      ignored: ['**/src-tauri/**'],
    },
  },

  build: {
    // 目标浏览器内核：WebView2（Chromium 105+）
    target: 'chrome105',
    // 产物写到 dist/，与 tauri.conf.json 的 frontendDist: "../dist" 对应
    outDir: 'dist',
    // 关闭 sourcemap，减小产物体积（本地应用不需要）
    sourcemap: false,
    rollupOptions: {
      output: {
        // 把体积大且很少变动的第三方库单独打包。
        // 好处有两个：主包变小、首屏更快；这些库内容稳定，缓存命中率也高。
        manualChunks: {
          codemirror: [
            '@codemirror/state',
            '@codemirror/view',
            '@codemirror/commands',
            '@codemirror/language',
            '@codemirror/lang-markdown',
            '@codemirror/search',
          ],
          markdown: ['markdown-it', 'markdown-it-anchor', 'markdown-it-task-lists'],
        },
      },
    },
  },
});
