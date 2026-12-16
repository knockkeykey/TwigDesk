import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: ['src/shared/tabTitles.ts'], write: false, format: 'esm',
});
const { displayTitles } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

test('title display only strips recognized site boilerplate and keeps unread counts', () => {
  const cases = [
    ['github.com/Ciao1019/ArcMD', 'GitHub - Ciao1019/ArcMD: Native app · GitHub', 'ArcMD · Native app'],
    ['www.google.com/search?q=a', '镜头运动 - Google 搜索', '镜头运动'],
    ['www.xiaohongshu.com/search_result?keyword=arc', 'arc浏览器 - 小红书搜索', 'arc浏览器'],
    ['www.bilibili.com/video/BV12', '如何使用 Claude Code_哔哩哔哩_bilibili', '如何使用 Claude Code'],
    ['t.bilibili.com/', '动态首页-哔哩哔哩', '动态首页'],
    ['search.bilibili.com/all?keyword=bcs', '凤骚律师-哔哩哔哩_bilibili', '凤骚律师'],
    ['mail.google.com/mail/u/0', '(2) 收件箱 - Gmail', '(2) 收件箱'],
    ['x.com/name/status/123', '(3) Kōda on X: "GPT Image 2" / X', '(3) Kōda · GPT Image 2'],
  ];
  const tabs = cases.map(([url, title], tabId) => Object.freeze({ url: 'https://' + url, title, tabId }));
  const result = displayTitles(tabs);
  cases.forEach(([, , expected], id) => assert.equal(result.get(id), expected));
});

test('matching GitHub names keep the owner across workspaces, case variations and duplicate tabs', () => {
  const tabs = ['One/ArcMD', 'One/ArcMD', 'Two/arcmd'].map((title, tabId) => ({
    workspaceId: String(tabId), url: 'https://github.com/' + title, title, tabId,
  }));
  assert.equal(displayTitles(tabs.slice(0, 2)).get(0), 'ArcMD');
  assert.deepEqual([...displayTitles(tabs).values()], tabs.map(tab => tab.title));
});

test('unknown URLs, lookalikes, issue pages and ambiguous titles are left alone', () => {
  const tabs = [
    ['https://github.com/a/b/issues/1', 'a/b: Issue'],
    ['https://github.com/a/b', 'a/c: Personal note'],
    ['https://github.com/a/b', 'Custom title'],
    ['https://www.google.com.example.org/search', 'Search - Google 搜索'],
    ['about:blank', 'Foo - Gmail'],
    ['https://[', 'Bad URL'],
    ['https://x.com/name/status/1', 'https://x.com/name/status/1'],
  ].map(([url, title], tabId) => ({ url, title, tabId }));
  assert.equal(displayTitles(tabs).size, 0);
});
