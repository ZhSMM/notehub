/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 调用系统目录选择框，让用户挑一个文件夹作为笔记库。
 *
 * 为什么单独抽一个文件？
 *   @tauri-apps/plugin-dialog 的 open() 在 Web 环境下（没装 Tauri 运行时）会直接抛错，
 *   把它包在一个函数里，好处是错误处理集中在一处，调用方只要 try/catch 一次。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * 无（只是选路径）。选完之后由调用方去调 open_vault(path)。
 * ============================================================================
 */

import { open } from '@tauri-apps/plugin-dialog';

/**
 * 弹出目录选择框。
 *
 * @returns 用户选中的目录绝对路径；用户取消时返回 null
 */
export async function pickVaultDirectory(): Promise<string | null> {
  const selected = await open({
    // 只允许选文件夹，不能选文件
    directory: true,
    // 只选一个
    multiple: false,
    title: '选择笔记库目录',
  });

  // 插件的返回类型是 string | string[] | null：
  // multiple 为 false 时只会返回 string 或 null，这里再做一次收窄以防万一
  if (typeof selected === 'string') {
    return selected;
  }
  return null;
}
