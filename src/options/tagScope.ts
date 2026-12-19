// Literal text, including a literal "*" in a URL, must stay distinct from wildcards.
export const digits = Symbol('digits');
export const anyPart = Symbol('anyPart');
type Numbered = { before: string; after: string; value: string };
export type Part = string | typeof digits | typeof anyPart | Numbered;

export function numbered(text: string): Numbered | undefined {
  const match = /^([a-z][\w.-]*?[-_])(\d+)(\.[a-z][\w-]*)?$/i.exec(text);
  return match ? { before: match[1], value: match[2], after: match[3] ?? '' } : undefined;
}

export function dateIndex(parts: string[]) {
  return parts.findIndex((p, i) => /^(19|20)\d\d$/.test(p) && /^(0?[1-9]|1[0-2])$/.test(parts[i + 1]));
}

function readable(part: Part): string {
  if (part === digits) return '任意数字';
  if (part === anyPart) return '任意名称';
  if (typeof part === 'object') return part.before + '编号' + part.after;
  return part;
}

const sections = new Map([
  ['products', '商品'], ['product', '商品'], ['orders', '订单'], ['articles', '文章'],
  ['videos', '视频'], ['issues', 'Issue'], ['posts', '帖子'], ['users', '用户'],
  ['shops', '店铺'], ['projects', '项目'], ['docs', '文档'], ['blog', '博客'],
]);
const section = (part?: Part) => typeof part === 'string' ? sections.get(part.toLowerCase()) : undefined;
const display = (list: Part[]) => '/' + list.map(readable).join('/');
const next = (n: string) => String(BigInt(n) + 1n).padStart(n.length, '0');

type Context = {
  hosts: string[];
  first: string[];
  app: string;
  hasExtra: boolean;
  date: number;
};

// Describe the validated scope, even if a model supplied a misleading caption.
// Keep example values in the local detail only. Titles are reused in follow-up prompts.
export function explainScope(parts: Part[], children: boolean, context: Context) {
  const { hosts, first, app, hasExtra, date } = context;
  const site = hosts.length === 1 ? hosts[0] : '这 ' + hosts.length + ' 个网站';
  const last = parts.at(-1);
  const parent = parts.slice(0, -1);
  const datedBlog = date === 1 && parts[0] === 'blog' && parts[1] === digits && parts[2] === digits;
  const weekly = parts.length === 4 && parts[0] === 'blog' && date === 1 &&
    /^weekly[-_]issue[-_]\d+(?:\.html?)?$/i.test(first[3]);
  const page = app + display(parts);
  const container = (list: Part[]) => {
    if (list.length === 2 && section(list[0]) && typeof list[1] === 'string' && /^\d+$/.test(list[1]))
      return section(list[0]) + ' ' + list[1];
    return app + display(list);
  };

  if (children) {
    if (last === undefined) {
      if (app) return { description: '这个应用里的所有页面', detail: '包括从 ' + app + ' 打开的其他功能页。' };
      return { description: hosts.length === 1 ? '整个网站' : '这些网站的所有网页', detail: site + ' 的所有网页都会打标签。' };
    }
    if (datedBlog && parts.length === 3)
      return { description: '博客里按年月发布的所有内容', detail: '包括各个月份的文章和其他页面，不限于某个系列。' };
    const noun = section(last);
    if (noun && (parent.length === 0 || (parent.length === 2 && section(parent[0]) && typeof parent[1] === 'string' && /^\d+$/.test(parent[1])))) {
      const where = parent.length ? container(parent) + ' 的' : '';
      return {
        description: noun + '栏目下的所有页面',
        detail: '包括' + where + noun + '栏目首页、详情页和其他子页面。',
      };
    }
    return {
      description: noun ? noun + '栏目下的所有页面' : '这个栏目和它下面的所有网页',
      detail: '包括 ' + page + ' 和它下面的所有页面。',
    };
  }

  if (parts.every((p) => typeof p === 'string')) {
    if (/^search$/i.test(String(last)))
      return { description: '这个搜索页的所有结果', detail: '只要还是 ' + page + '，换了搜索关键词也算。' };
    const number = first.at(-1) ?? '';
    const noun = section(parent.at(-1));
    if (hasExtra && !weekly && !(noun && /^\d+$/.test(number)))
      return { description: '使用同一网址的网页', detail: '只看 ' + page + '，链接后附带的编号、搜索词等信息不同也算。' };
    const description = hosts.length > 1 ? '这些网站上的同名页面'
      : !parts.length && !app ? '只给网站首页打标签'
      : weekly ? '只给这一期周刊打标签'
      : noun && /^\d+$/.test(number) ? '只给这个' + noun + '页面打标签'
      : '只给这个网页打标签';
    const example = weekly ? '第 ' + numbered(number)!.value + ' 期' : noun && /^\d+$/.test(number) ? '编号 ' + number : page;
    return { description, detail: example + '，通过分享链接打开也算。' };
  }

  if (typeof last === 'object') {
    const another = next(last.value);
    if (weekly && datedBlog)
      return { description: '这个博客的所有周刊', detail: '第 ' + last.value + ' 期、第 ' + another + ' 期和以后各期都算，其他文章不算。' };
    const example = (n: string) => last.before + n + last.after;
    return {
      description: '同一系列中不同编号的网页',
      detail: '例如 ' + example(last.value) + ' 和 ' + example(another) + '，都在 ' + app + display(parent) + ' 下。',
    };
  }
  if (last === digits) {
    const noun = section(parent.at(-1));
    const id = first.at(-1) || '123';
    const numbers = id + '、' + next(id);
    const base = parent.length ? app + display(parent) + '/' : app + '/';
    if (noun === 'Issue' && parent.length === 3 && hosts.length === 1 && hosts[0] === 'github.com') {
      const all = parent[0] === anyPart && parent[1] === anyPart;
      return {
        description: all ? '所有仓库的 Issue 详情页' : '指定仓库的 Issue 详情页',
        detail: (all ? '' : display(parent.slice(0, 2)) + ' 中的 ') + 'Issue #' + id + '、#' + next(id) + ' 等都算，不包括列表页。',
      };
    }
    if (noun && parent.every((p) => typeof p === 'string')) {
      const within = parent.length === 1 ? '' : '在' + container(parent.slice(0, -1)) + ' 里，';
      return { description: '不同编号的' + noun + '详情页', detail: within + '编号 ' + numbers + ' 等都算，不包括列表页。' };
    }
    return { description: '末尾编号不同的网页', detail: '例如 ' + base + id + ' 和 ' + base + next(id) + '。' };
  }
  return {
    description: last === anyPart ? '同一栏目中的不同网页' : '不同栏目里的同名网页',
    detail: '例如 ' + page + '，再往下的子页面不算。',
  };
}
