/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 模糊匹配：命令面板用它把用户输入的关键词和候选标题对上。
 *
 * 【什么叫"模糊"】
 *   用户想找「Tauri 架构」，可能只敲 "taur"、"t 架"、甚至 "ta架构"。
 *   只要候选串里**按顺序**能挑出这些字符，就认为命中（子序列匹配）。
 *
 * 【为什么不能直接用 includes】
 *   includes 要求字符**连续**。命令面板要是只能连续匹配，
 *   用户就得记得标题的完整拼写，体验会非常差。
 *
 * 【打分规则（为什么这么排）】
 *   命中的候选要**排个序**，越像用户想找的越靠前。我们的经验规则：
 *     1. 连续命中加分越多（"arch" 连续比 "a-r-c-h" 散的好）；
 *     2. 词首命中加分（打头的字母、单词/路径分隔符之后的字母）；
 *     3. 完全匹配开头加分最多；
 *     4. 候选串越短越好（避免"笔记"排在"笔记模板"前面）。
 *
 * 【为什么放在 lib/ 而不是 components/】
 *   这是纯函数，不依赖 React 和 DOM，可以直接在 Node 里跑单元测试
 *   （见 tests/frontend/frontend.test.ts）。和 scrollSync.ts 是同一个思路。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * 无。纯算法。
 * ============================================================================
 */

/** 一次匹配的结果 */
export interface FuzzyMatch {
  /** 分数，越大越靠前 */
  score: number;
  /** 命中字符在候选串里的下标（用来做高亮） */
  indices: number[];
}

/** 字符是不是"词首"（前一个字符是分隔符） */
function isBoundary(text: string, index: number): boolean {
  if (index === 0) {
    return true;
  }
  const prev = text[index - 1];
  return prev === ' ' || prev === '-' || prev === '_' || prev === '/' || prev === '.' || prev === ':';
}

/**
 * 模糊匹配。
 *
 * @param query 用户输入（不区分大小写）
 * @param target 候选文本
 * @returns 命中返回分数和下标；不命中返回 null
 */
export function fuzzyMatch(query: string, target: string): FuzzyMatch | null {
  const q = query.trim().toLowerCase();
  const t = target.toLowerCase();

  // 空查询 → 全部命中（分数 0，让调用方按自己的顺序排）
  if (!q) {
    return { score: 0, indices: [] };
  }

  const indices: number[] = [];
  let score = 0;
  let cursor = 0;
  let consecutive = 0;

  for (const ch of q) {
    const found = t.indexOf(ch, cursor);
    if (found === -1) {
      // 这个字符在剩下的部分里找不到了 → 整个查询不是子序列
      return null;
    }

    if (indices.length > 0 && found === cursor) {
      // 连续命中：越连续越像用户想要的那个
      consecutive += 1;
      score += 6 + consecutive * 2;
    } else {
      consecutive = 0;
      score += 2;
    }

    if (found === 0) {
      // 开头命中
      score += 10;
    } else if (isBoundary(t, found)) {
      // 词首命中
      score += 5;
    }

    indices.push(found);
    cursor = found + 1;
  }

  // 候选串越短越靠前（扣分），但别扣太多，免得长标题被压得太狠
  const extra = Math.min(t.length - q.length, 60);
  score -= extra * 0.25;

  return { score, indices };
}

/**
 * 在候选列表里做模糊搜索。
 *
 * @param query 查询词
 * @param items 候选数组
 * @param getText 从候选里取出用于匹配的文本
 * @param limit 最多返回几条
 * @returns 按分数从高到低排好的候选
 */
export function fuzzySearch<T>(
  query: string,
  items: readonly T[],
  getText: (item: T) => string,
  limit = 50,
): T[] {
  const scored: Array<{ item: T; score: number }> = [];

  for (const item of items) {
    const match = fuzzyMatch(query, getText(item));
    if (match) {
      scored.push({ item, score: match.score });
    }
  }

  // 分数相同时保持原顺序（稳定排序），
  // 这样"笔记"和"笔记模板"这类同前缀的候选不会每次刷新都乱跳。
  scored.sort((a, b) => b.score - a.score);

  return scored.slice(0, limit).map((entry) => entry.item);
}
