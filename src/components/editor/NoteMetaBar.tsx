/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 编辑器上方的"属性行"：标题 + 标签。
 *
 * 【为什么需要它】
 *   front-matter（`id:` / `title:` / `tags:` 那一段 YAML）现在**不在编辑器里显示**。
 *   好处是用户不会手滑删掉 `---` 或某个字段，把整个元数据块搞坏
 *   （以前保存时会被重建，用户自己写的字段全丢）。
 *   代价是：以前能靠手改 front-matter 来改标题和标签，现在没地方改了。
 *   这个组件就是那个"新地方"——不用手写 YAML，点几下就能改。
 *
 * 【它和后端的关系】
 *   标题和标签最终存在 front-matter 里，而 front-matter 由**后端**管理。
 *   所以改标题/标签 = 调一次保存（把当前正文连同新的标题标签一起发过去），
 *   后端把它们合并进文件，并更新索引里的标题和标签。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - 用 `useState` 存"草稿"（用户正在输入的东西），失焦或按回车才真正提交；
 * - 切换笔记时（uid 变化）把草稿重置成新笔记的值；
 * - 值没变就不提交，免得每次失焦都写一次盘。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * save_note(uid, body, title, tags) —— 间接使用（editorStore.updateMeta）
 * ============================================================================
 */

import { useEffect, useState } from 'react';
import { FileText, Tag } from 'lucide-react';
import { useEditorStore } from '../../store/editorStore';

/**
 * 把标签数组和用户输入的字符串比较。
 *
 * 【为什么不直接比字符串】
 *   用户输入 "a, b" 和存着的 ["a","b"] 在字符串层面不一样，
 *   但语义一样。不比较的话，每次失焦都会无谓地写一次盘。
 */
function sameTags(a: string[], b: string[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  return a.every((tag, index) => tag === b[index]);
}

/** 把 "a, b，c" 这样的输入拆成标签数组 */
function parseTags(input: string): string[] {
  return input
    .split(/[,，]/)
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0);
}

export function NoteMetaBar() {
  const uid = useEditorStore((state) => state.uid);
  const title = useEditorStore((state) => state.title);
  const tags = useEditorStore((state) => state.tags);
  const updateMeta = useEditorStore((state) => state.updateMeta);

  /** 用户正在输入的标题 */
  const [titleDraft, setTitleDraft] = useState('');
  /** 用户正在输入的标签（逗号分隔） */
  const [tagsDraft, setTagsDraft] = useState('');

  // 切换笔记时重置草稿。
  //
  // 【为什么只依赖 uid】
  //   如果把 title/tags 也放进依赖，用户正在输入的草稿会被 store 的回写冲掉
  //   （保存后 store 会用后端返回的 title 更新自己 → 草稿被重置 → 用户刚打的字没了）。
  useEffect(() => {
    setTitleDraft(title);
    setTagsDraft(tags.join(', '));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid]);

  // 没打开笔记 → 不显示这一行
  if (!uid) {
    return null;
  }

  /** 提交草稿（值确实变了才提交） */
  const commit = async () => {
    const newTitle = titleDraft.trim();
    const newTags = parseTags(tagsDraft);
    if (newTitle === title && sameTags(newTags, tags)) {
      return;
    }
    // 【为什么要传 newTags 而不是 tags】
    //   `tags` 是 store 里的**旧值**，`newTags` 才是用户输入框里解析出来的**新值**。
    //   早先这里传的是 `tags`，于是"只改标签、不改标题"的情况下：
    //     判定条件发现标签变了 → 进了提交分支 → 却把旧标签传回后端 → 等于没改。
    //   标题那一路因为 newTitle 确实变了所以能生效，标签那一路被静默丢掉了。
    await updateMeta(newTitle, newTags);
  };

  /** 回车 = 提交（并阻止换行） */
  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void commit();
    }
  };

  return (
    <div className="meta-bar">
      <label className="meta-bar__field meta-bar__field--title">
        <FileText size={13} aria-hidden="true" />
        <input
          type="text"
          className="meta-bar__input"
          value={titleDraft}
          placeholder="标题"
          aria-label="笔记标题"
          onChange={(event) => setTitleDraft(event.target.value)}
          onBlur={() => void commit()}
          onKeyDown={handleKeyDown}
        />
      </label>

      <label className="meta-bar__field meta-bar__field--tags">
        <Tag size={13} aria-hidden="true" />
        <input
          type="text"
          className="meta-bar__input"
          value={tagsDraft}
          placeholder="标签（逗号分隔）"
          aria-label="笔记标签"
          onChange={(event) => setTagsDraft(event.target.value)}
          onBlur={() => void commit()}
          onKeyDown={handleKeyDown}
        />
      </label>
    </div>
  );
}
