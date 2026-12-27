/**
 * 第三方库的类型补充声明。
 *
 * 为什么需要这个文件？
 *   `markdown-it-task-lists` 这个包没有自带 TypeScript 类型声明，
 *   TypeScript 编译时会报「找不到模块 xxx 或它对应的类型声明」。
 *
 *   这里用 `declare module` 手动补一个最小可用的类型。
 *
 * 注意几点：
 *   1. 本文件里**不能有顶层 import/export**。
 *      只要出现了顶层 import/export，这个 .d.ts 就会被当成「模块增强」而不是
 *      「环境模块声明」，而模块增强要求被增强的模块必须已经存在——
 *      结果就是报「找不到模块」的错误。所以下面用 `import('...')` 这种
 *      **类型位置**的写法，它不会产生顶层 import，文件仍然是全局脚本。
 *   2. 这里没有用 `any`：我们描述了插件真实的调用形状
 *      （接收一个 markdown-it 实例 + 一个可选的选项对象），
 *      传错参数时 TypeScript 依然会报错。
 *   3. 我们**没有**为了绕过报错去关掉 tsconfig 的 strict——
 *      类型检查是初学者最重要的安全网，不该为了让编译通过而拆掉它。
 */
declare module 'markdown-it-task-lists' {
  /** 插件支持的选项 */
  interface TaskListsOptions {
    /** 是否禁用复选框交互，默认 false */
    enabled?: boolean;
    /** 是否用 <label> 包住复选框，默认 false */
    label?: boolean;
    /** <label> 放在文字后面，默认 false */
    labelAfter?: boolean;
  }

  /**
   * markdown-it 插件的形状。
   * 第一个参数是 markdown-it 实例（这里用 unknown 收着，
   * 因为本文件不想再 import markdown-it，见上面的说明）。
   */
  const taskLists: (md: unknown, options?: TaskListsOptions) => void;

  export default taskLists;
}
