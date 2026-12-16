import type { Sources } from '../shared/tabTitles';

// Read only specific elements. No innerText/layout pass over the whole page.
export function readTitleContext(sources: Sources) {
  const host = location.hostname;
  const match = (domain: string) => host === domain || host.endsWith('.' + domain);
  const text = (selector: string, max: number) => {
    const el = document.querySelector(selector);
    if (!el || el.closest('form,nav,aside,footer,script,style,input,textarea,[contenteditable=true],[hidden],[aria-hidden=true]')) return '';
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let result = '';
    for (let i = 0; i < 24 && result.length < max; i++) {
      const node = walker.nextNode();
      if (!node) break;
      if (!node.parentElement?.closest('script,style,form,textarea,[hidden],[contenteditable=true]'))
        result += ' ' + node.textContent?.slice(0, max);
    }
    return result.trim().slice(0, max);
  };
  const meta = (name: string) => document.querySelector<HTMLMetaElement>(
    'meta[name="' + name + '"],meta[property="' + name + '"]')?.content?.slice(0, 200) ?? '';
  const result: Record<string, string> = {};
  if (sources.headings) {
    result.h1 = text('h1', 100);
    result.h2 = text('main h2, article h2', 120);
  }
  if (sources.meta) {
    result.description = meta('description');
    result.share = (meta('og:title') + ' ' + meta('og:description')).slice(0, 200);
  }
  if (sources.specific) {
    const selectors = match('github.com') ? ['[itemprop="name"]', '.BorderGrid .f4', '#readme article p'] :
      match('x.com') || match('twitter.com') ? ['article [data-testid="User-Name"]', 'article [data-testid="tweetText"]'] :
      match('bilibili.com') ? ['.video-title', '.up-name', '#v_desc .desc-info-text'] :
      match('xiaohongshu.com') ? ['#detail-title', '#detail-desc'] :
      match('youtube.com') ? ['ytd-watch-metadata h1', '#channel-name', '#description-inline-expander'] :
      match('mail.google.com') ? ['h2.hP', '.gD', '.a3s.aiL'] :
      match('zhihu.com') ? ['.QuestionHeader-title', '.RichContent-inner p'] :
      match('ones.cn') || match('ones.com') ? ['.task-number', '.task-title', '.task-description'] :
      match('figma.com') ? ['[data-testid="file-name"]', '[data-testid="page-name"]'] :
      match('notion.so') || match('notion.site') ? ['.notion-page-block', '.notion-header-block', '.notion-text-block'] :
      match('chatgpt.com') || match('claude.ai') ? ['[data-message-author-role="user"],[data-testid="user-message"]'] : [];
    result.specific = selectors.map(s => text(s, 220)).filter(Boolean).join(' · ').slice(0, 300);
  }
  if (sources.excerpt && !/google\.[\w.]+$/.test(host) && !match('x.com') &&
      (result.specific?.length || 0) < 80 && (result.description?.length || 0) < 90) {
    result.excerpt = text('article p,main p,[role=main] p', 300);
  }
  return result;
}
