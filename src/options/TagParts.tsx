import { useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import type { TabNode, TagRule } from '../shared/types';
import { DEFAULT_TAG_RULES } from '../shared/tagEngine';

export function Modal({ children, close, title }: { children: ReactNode; close: () => void; title: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    el.querySelector<HTMLElement>('textarea, input:not([type=checkbox])')?.focus();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className="tag-modal"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <button className="tg-close" aria-label="关闭" onClick={close}>
        <X size={17} />
      </button>
      {children}
    </dialog>
  );
}

export function Address({ url, negative = false }: { url: URL; negative?: boolean }) {
  return (
    <code className={'tg-address' + (negative ? ' tg-negative' : '')}>
      <span>{url.protocol + '//'}</span>
      <b>{url.host}</b>
      <i>{url.pathname}</i>
      {(url.search || url.hash) && <em>{url.search + url.hash}</em>}
    </code>
  );
}

export function Pattern({ rule }: { rule: TagRule }) {
  const preset = DEFAULT_TAG_RULES.find((p) => p.id === rule.id && p.urlPattern === rule.urlPattern);
  const raw = rule.urlPattern;
  // Never guess a readable path from arbitrary lookaheads or alternations.
  if (!preset && rule.matchMode !== 'template' && !raw.startsWith('^https?://') && /[()[\]|^$]/.test(raw))
    return (
      <code className="tg-address" title={raw}>
        <span>{raw}</span>
      </code>
    );
  const short =
    preset?.id === 'rule-gitlab'
      ? 'github.com | gitlab.*'
      : preset?.id.startsWith('rule-ones-') && rule.domTextPattern
        ? 'ones.cn/…/issue/'
        : raw
            .replace(/^\^https?\??:\/\//, '')
            .replace(/\$$/, '')
            .replaceAll('\\.', '.')
            .replace('(?:\\?[^#]*)?#', '#')
            .replace('/?(?:[?#]|$)', '')
            .replace('(?:[/?#]|$)', '/…')
            .replaceAll('[^/?#]+', '任意段')
            .replaceAll('\\d+', '数字');
  const first = short.indexOf('/');
  return (
    <code className="tg-address" title={raw}>
      <b>{first < 0 ? short : short.slice(0, first)}</b>
      {first >= 0 &&
        short
          .slice(first)
          .split(/(任意段|数字|…)/)
          .map((s, i) => (!s ? null : i % 2 ? <strong key={i}>{s}</strong> : <i key={i}>{s}</i>))}
    </code>
  );
}

export function PagePicker({
  tabs,
  onPick,
  single = false,
}: {
  tabs: TabNode[];
  onPick: (urls: string[]) => void;
  single?: boolean;
}) {
  const [query, search] = useState('');
  const [selected, select] = useState<string[]>([]);
  const visible = tabs.filter((t) => (t.title + ' ' + t.url).toLowerCase().includes(query.toLowerCase()));
  return (
    <div className="tg-picker">
      <input placeholder="搜索标题或网址" value={query} onChange={(e) => search(e.target.value)} />
      <div className="tg-pages">
        {visible.map((t) => (
          <label key={t.tabId}>
            <input
              type={single ? 'radio' : 'checkbox'}
              checked={selected.includes(t.url)}
              onChange={(e) =>
                single
                  ? onPick([t.url])
                  : select(e.target.checked ? [...selected, t.url] : selected.filter((u) => u !== t.url))
              }
            />
            <span>
              {t.title}
              <Address url={new URL(t.url)} />
            </span>
          </label>
        ))}
        {!visible.length && <p>没有符合条件的网页</p>}
      </div>
      {!single && (
        <button className="tg-secondary" disabled={!selected.length} onClick={() => onPick(selected)}>
          添加选中网址（{selected.length}）
        </button>
      )}
    </div>
  );
}
