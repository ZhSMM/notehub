/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 命令面板（Ctrl+K）：一个统一的入口，能执行命令，也能跳转到笔记。
 *
 * 【为什么要有它】
 *   原来这些能力散落在顶栏工具栏、左栏分区和各个浮层里：
 *   "新建笔记"在左栏、"切换视图"在顶栏、"重建索引"在顶栏最右边……
 *   鼠标要跑好几个地方，键盘用户更是完全没法用。
 *   命令面板把它们收拢到一个输入框里：
 *   **打几个字 → 模糊匹配 → 回车执行**。
 *
 * 【两种模式】
 *   - 浏览模式：输入的是"要找什么"（命令名或笔记标题）；
 *   - 标题模式：选了「新建笔记」之后，输入的是"新笔记叫什么"。
 *     切过去的时候会把原来的查询词清掉，避免用户以为搜索没反应。
 *
 * 【为什么自己写而不用现成的库】
 *   现成的命令面板库（cmdk 之类）要额外装一个依赖，
 *   而且它们大多假设"列表是外部传进来的"，
 *   而这里的候选要**每次打开时现算**（见 lib/commands.ts 的说明）。
 *   自己写一个也就一百来行，还能顺手把模糊搜索算法抽成可测的纯函数。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * list_note_titles —— 列出全部笔记标题，面板里搜笔记用
 * 其余动作都转发给 lib/commands.ts 里注册的命令
 * ============================================================================
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FileText, Search, Terminal } from 'lucide-react';
import * as api from '../../api/client';
import { useCommandStore } from '../../store/commandStore';
import { useEditorStore } from '../../store/editorStore';
import { buildCommands, type Command } from '../../lib/commands';
import { fuzzySearch } from '../../lib/fuzzy';

/** 面板里的一条候选 */
type PaletteItem =
  | { kind: 'command'; key: string; title: string; category: string; shortcut?: string; command: Command }
  | { kind: 'note'; key: string; title: string };

/** 最多显示多少条 */
const MAX_ITEMS = 40;

export function CommandPalette() {
  const isOpen = useCommandStore((state) => state.isOpen);
  const close = useCommandStore((state) => state.close);
  const awaitingTitleFor = useCommandStore((state) => state.awaitingTitleFor);
  const awaitTitle = useCommandStore((state) => state.awaitTitle);
  const cancelTitle = useCommandStore((state) => state.cancelTitle);

  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [notes, setNotes] = useState<Array<{ uid: string; title: string }>>([]);
  const [notesLoading, setNotesLoading] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);

  // 命令列表每次打开时现算（状态可能变了）
  const commands = useMemo(() => (isOpen ? buildCommands() : []), [isOpen, query]);

  // ---- 打开时重置状态 ----
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    setQuery('');
    setSelectedIndex(0);
    // 输入框自动获得焦点（否则用户还得先点一下）
    // 用 requestAnimationFrame 是为了等 DOM 真的把 input 挂上去
    requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  }, [isOpen]);

  // ---- 拉取全部笔记标题（用于搜笔记）----
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    let cancelled = false;
    setNotesLoading(true);
    api
      .listNoteTitles()
      .then((pairs) => {
        if (cancelled) {
          return;
        }
        setNotes(pairs.map(([uid, title]) => ({ uid, title })));
      })
      .catch(() => {
        // 拉不到标题就只用命令，不影响面板本身
        if (!cancelled) {
          setNotes([]);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setNotesLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  // ---- 计算候选列表 ----
  const items = useMemo<PaletteItem[]>(() => {
    const trimmed = query.trim();

    // 有查询词时：笔记排前面（用户多半是在找一篇笔记），
    // 命令排后面。没有查询词时：只列命令（这就是"命令面板"的本职）。
    const noteItems: PaletteItem[] =
      trimmed.length > 0
        ? fuzzySearch(trimmed, notes, (note) => note.title, MAX_ITEMS).map((note) => ({
            kind: 'note' as const,
            key: `note:${note.uid}`,
            title: note.title,
          }))
        : [];

    const commandItems: PaletteItem[] = fuzzySearch(
      trimmed,
      commands,
      (command) => `${command.title} ${command.keywords ?? ''}`,
      MAX_ITEMS,
    ).map((command) => ({
      kind: 'command' as const,
      key: `cmd:${command.id}`,
      title: command.title,
      category: command.category,
      shortcut: command.shortcut,
      command,
    }));

    return [...noteItems, ...commandItems].slice(0, MAX_ITEMS);
  }, [query, commands, notes]);

  // 查询词变了，选中项要回到第一个
  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  // 选中项变化时，把它滚进视野
  useEffect(() => {
    const list = listRef.current;
    if (!list) {
      return;
    }
    const active = list.querySelector('.command-palette__item--active');
    if (active instanceof HTMLElement) {
      active.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedIndex]);

  /** 执行一条候选 */
  const runItem = useCallback(
    (item: PaletteItem | undefined) => {
      if (!item) {
        return;
      }
      if (item.kind === 'note') {
        close();
        void useEditorStore.getState().openNote(item.key.slice('note:'.length));
        return;
      }
      // 需要先问标题的命令 → 切到标题模式
      if (item.command.prompt) {
        awaitTitle(item.command.id);
        setQuery('');
        setSelectedIndex(0);
        requestAnimationFrame(() => inputRef.current?.focus());
        return;
      }
      close();
      void item.command.run();
    },
    [close, awaitTitle],
  );

  /** 提交标题模式下的输入 */
  const submitTitle = useCallback(() => {
    const command = commands.find((c) => c.id === awaitingTitleFor);
    if (!command) {
      cancelTitle();
      return;
    }
    const value = query.trim();
    if (!value) {
      // 没填标题 → 退回浏览模式
      cancelTitle();
      return;
    }
    close();
    void command.run(value);
  }, [commands, awaitingTitleFor, query, close, cancelTitle]);

  /** 键盘操作 */
  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      // 在标题模式下按 Esc → 退回浏览模式（而不是直接关掉整个面板）
      if (awaitingTitleFor) {
        cancelTitle();
        setQuery('');
      } else {
        close();
      }
      return;
    }

    if (awaitingTitleFor) {
      if (event.key === 'Enter') {
        event.preventDefault();
        submitTitle();
      }
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setSelectedIndex((index) => (items.length === 0 ? 0 : (index + 1) % items.length));
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setSelectedIndex((index) =>
        items.length === 0 ? 0 : (index - 1 + items.length) % items.length,
      );
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      runItem(items[selectedIndex]);
    }
  };

  if (!isOpen) {
    return null;
  }

  const prompt = awaitingTitleFor
    ? commands.find((c) => c.id === awaitingTitleFor)?.prompt
    : undefined;

  return (
    <div className="command-palette" role="dialog" aria-modal="true" aria-label="命令面板">
      {/* 点击遮罩关闭 */}
      <div className="command-palette__backdrop" onClick={close} />

      <div className="command-palette__panel">
        <div className="command-palette__input-row">
          {prompt ? (
            <Terminal size={15} aria-hidden="true" />
          ) : (
            <Search size={15} aria-hidden="true" />
          )}
          <input
            ref={inputRef}
            className="command-palette__input"
            type="text"
            value={query}
            placeholder={prompt?.placeholder ?? '搜索命令或笔记…'}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleKeyDown}
            spellCheck={false}
            autoComplete="off"
          />
        </div>

        <ul className="command-palette__list" ref={listRef}>
          {items.length === 0 ? (
            <li className="command-palette__empty">
              {notesLoading ? '正在加载…' : '没有匹配的结果'}
            </li>
          ) : (
            items.map((item, index) => (
              <li
                key={item.key}
                className={`command-palette__item${
                  index === selectedIndex ? ' command-palette__item--active' : ''
                }`}
                onMouseEnter={() => setSelectedIndex(index)}
                onClick={() => runItem(item)}
              >
                {item.kind === 'note' ? (
                  <FileText size={14} aria-hidden="true" />
                ) : (
                  <Terminal size={14} aria-hidden="true" />
                )}
                <span className="command-palette__title">{item.title}</span>
                {item.kind === 'command' && (
                  <span className="command-palette__category">{item.category}</span>
                )}
                {item.kind === 'command' && item.shortcut && (
                  <span className="command-palette__shortcut">{item.shortcut}</span>
                )}
              </li>
            ))
          )}
        </ul>

        <div className="command-palette__footer">
          <span>↑↓ 选择</span>
          <span>Enter 执行</span>
          <span>Esc 关闭</span>
          {prompt && (
            <span className="command-palette__footer-hint">
              {prompt.confirmLabel}：输入标题后回车
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
