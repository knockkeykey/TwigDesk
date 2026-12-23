import { tr } from '../shared/i18n';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, ChevronUp, Folder, X } from 'lucide-react';
import type { Settings, TabNode, TagRule, Workspace } from '../shared/types';
import { DEFAULT_TAG_RULES } from '../shared/tagEngine';

export function Modal({ children, close, title, picking }: { children: ReactNode; close: () => void; title: string; picking?: boolean }) {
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
      {picking ? (
        <button className="tg-collapse tg-link" onClick={close}>
          <ChevronUp size={16} />{tr("收起")} </button>
      ) : (
        <button className="tg-close" aria-label={tr("关闭")} onClick={close}>
          <X size={17} />
        </button>
      )}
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
          .map((s, i) => (!s ? null : i % 2 ? <strong key={i}>{tr(s)}</strong> : <i key={i}>{s}</i>))}
    </code>
  );
}

export function PagePicker({
  tabs, workspaces, ungrouped, single, selected, select, onPick,
}: {
  tabs: TabNode[];
  workspaces: Workspace[];
  ungrouped: Settings['ungroupedAppearance'];
  single: boolean;
  selected: string[];
  select: (urls: string[]) => void;
  onPick: (urls: string[]) => void;
}) {
  // null represents ungrouped tabs, undefined shows the workspace list.
  const [scope, setScope] = useState<string | null>();
  const [query, search] = useState('');
  const groups = useMemo(() => {
    const byId = new Map<string | null, TabNode[]>();
    for (const tab of tabs) {
      if (!byId.has(tab.workspaceId)) byId.set(tab.workspaceId, []);
      byId.get(tab.workspaceId)!.push(tab);
    }
    return [{ id: null, name: ungrouped?.name || tr("未分组"), color: ungrouped?.color ?? 'blue' }, ...workspaces]
      .map(({ id, name, color }) => ({ id, name, color, pages: byId.get(id) ?? [] }))
      .filter((group) => group.pages.length);
  }, [tabs, workspaces, ungrouped]);
  const current = groups.find((group) => group.id === scope);
  const keyword = query.trim().toLowerCase();
  const visible = current?.pages.filter((t) => (t.title + ' ' + t.url).toLowerCase().includes(keyword));
  const matching = groups.filter((group) => group.name.toLowerCase().includes(keyword));
  const placeholder = current ? tr("搜索标题或网址") : tr("搜索工作区");
  function navigate(id?: string | null) {
    search('');
    setScope(id);
  }
  return (
    <div className="tg-picker">
      <header>
        {current && (
          <button className="tg-link" aria-label={tr("返回工作区")} onClick={() => navigate()}>
            <ChevronLeft size={16} />{tr("工作区")} </button>
        )}
        <h2 title={current?.name}>{current ? current.name : tr("选择工作区")}</h2>
      </header>
      <input key={placeholder} autoFocus type="text" aria-label={placeholder} placeholder={placeholder}
        value={query} onChange={(e) => search(e.target.value)} />
      <div key={current ? 'pages' : 'workspaces'} className="tg-picker-list">
        {visible ? visible.map((t) => (
          <label key={t.tabId} title={t.title + '\n' + t.url}>
            <input
              type={single ? 'radio' : 'checkbox'}
              checked={!single && selected.includes(t.url)}
              onChange={(e) => single ? onPick([t.url])
                : select(e.target.checked ? [...selected, t.url] : selected.filter((u) => u !== t.url))}
            />
            <span>
              <span>{t.title || new URL(t.url).host}</span>
              <small>{t.url}</small>
            </span>
          </label>
        )) : matching.map(({ id, name, color, pages }) => (
          <button key={id ?? 'ungrouped'} data-ws-color={color} onClick={() => navigate(id)}>
            <Folder size={18} />
            <span title={name}>{name}</span>
            {!single && pages.some((t) => selected.includes(t.url)) && <small className="tg-picked">{tr("已选")}</small>}
            <small>{tr("{0} 个网页", pages.length)}</small>
            <ChevronRight size={15} />
          </button>
        ))}
        {!(visible ?? matching).length && (
          <p>{!groups.length ? tr("暂无可选择的网页") : current ? tr("没有符合条件的网页") : tr("没有符合条件的工作区")}</p>
        )}
      </div>
      {!single && (current || selected.length > 0) && (
        <footer className="tg-footer">
          <span aria-live="polite">{tr("共选 {0} 个网址", selected.length)}</span>
          <button className="tg-link" disabled={!selected.length} onClick={() => select([])}>{tr("清空")}</button>
          <button className="tg-primary" disabled={!selected.length} onClick={() => onPick(selected)}>{tr("添加网址")}</button>
        </footer>
      )}
    </div>
  );
}
