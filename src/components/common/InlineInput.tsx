/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 一个「行内输入框」，用于新建节点和重命名节点。
 *
 * 为什么不用浏览器自带的 prompt()？
 *   prompt() 是同步阻塞的、会冻结整个窗口，而且样式完全由浏览器决定，
 *   在桌面应用里非常难看，还不好做校验。这里自己实现一个小的行内输入框。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - Enter 提交，Esc 取消，失焦也会提交（符合直觉）
 * - `finished` 标记用来保证**只提交一次**：
 *   失焦提交之后如果用户又按了 Enter，不应该提交第二次。
 * ============================================================================
 */

import { useEffect, useRef, useState } from 'react';

export interface InlineInputProps {
  /** 初始内容（重命名时把旧标题带进来） */
  initialValue?: string;
  /** 占位提示文字 */
  placeholder?: string;
  /** 确认时回调；传入的是去掉首尾空格后的文本 */
  onCommit: (value: string) => void;
  /** 取消时回调 */
  onCancel: () => void;
  /** 额外的 class，方便调用方定制样式 */
  className?: string;
  /** 是否自动全选文本（重命名时体验更好） */
  autoSelect?: boolean;
}

export function InlineInput({
  initialValue = '',
  placeholder = '',
  onCommit,
  onCancel,
  className = '',
  autoSelect = true,
}: InlineInputProps) {
  const [value, setValue] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement | null>(null);
  // finished 保证一次编辑只提交一次（失焦提交后，再按 Enter 不会重复提交）
  const finishedRef = useRef(false);

  useEffect(() => {
    // 挂载后自动聚焦，并把光标放到末尾
    const input = inputRef.current;
    if (!input) {
      return;
    }
    input.focus();
    if (autoSelect) {
      input.select();
    } else {
      const end = input.value.length;
      input.setSelectionRange(end, end);
    }
  }, [autoSelect]);

  /** 统一出口：保证只提交一次 */
  const finish = (text: string) => {
    if (finishedRef.current) {
      return;
    }
    finishedRef.current = true;
    onCommit(text.trim());
  };

  return (
    <input
      ref={inputRef}
      className={`inline-input ${className}`.trim()}
      value={value}
      placeholder={placeholder}
      onChange={(event) => setValue(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          // 空字符串不允许提交（否则会造出一个没有名字的节点）
          if (value.trim()) {
            finish(value);
          } else {
            onCancel();
          }
        } else if (event.key === 'Escape') {
          event.preventDefault();
          finishedRef.current = true;
          onCancel();
        }
      }}
      onBlur={() => {
        if (value.trim()) {
          finish(value);
        } else {
          finishedRef.current = true;
          onCancel();
        }
      }}
    />
  );
}
