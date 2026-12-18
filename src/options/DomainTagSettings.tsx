import { useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { DomainTagForm } from '../shared/DomainTagForm';
import { getTagHost, isTagHost } from '../shared/domainTagging';
import { sendMessage } from '../shared/runtime';
import type { DomainTaggingState, TabNode } from '../shared/types';
import { Modal, PagePicker } from './TagParts';
import { TagIllustration } from './TagIllustration';
import { parseAddress } from './tagSuggestions';

export function DomainTagSettings({ hosts, tabs }: { hosts: DomainTaggingState['hosts']; tabs: TabNode[] }) {
  const [editing, edit] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [pick, setPick] = useState(false);
  const [query, search] = useState('');
  const [status, report] = useState('');
  const address = parseAddress(input);
  const host = editing || (address && getTagHost(address.href));
  const saved = Object.entries(hosts)
    .filter(
      ([domain, record]) =>
        record.tag && (domain + ' ' + record.tag.label).toLowerCase().includes(query.trim().toLowerCase()),
    )
    .sort(([a], [b]) => a.localeCompare(b));
  const close = () => {
    edit(null);
    setInput('');
    setPick(false);
  };
  async function remove(domain: string) {
    if (!confirm('移除 ' + domain + ' 的标签？这些页面将恢复自动识别。')) return;
    try {
      const result = await sendMessage({ type: 'SET_DOMAIN_TAG', host: domain, tag: null });
      report(result.ok ? '域名标签已移除' : '移除失败，请重试');
    } catch {
      report('移除失败，请重试');
    }
  }
  return (
    <>
      <div className="tg-tools">
        <label className="tg-search">
          <Search size={15} />
          <input
            type="search"
            placeholder="搜索标签或域名"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <button className="tg-primary" onClick={() => edit('')}>
          <Plus size={15} />
          新增域名标签
        </button>
      </div>
      <div className="tg-list">
        {!saved.length && (
          <div className="rule-empty-state">
            <TagIllustration mood="empty" />
            {query ? '没有匹配的域名' : '还没有域名标签，试试添加一个常用网站。'}
          </div>
        )}
        {saved.map(([domain, record]) => (
          <div className="tg-row" key={domain}>
            <button className="tg-heading" onClick={() => edit(domain)}>
              <span className="tag-pill" data-tone={record.tag!.tone}>
                {record.tag!.label}
              </span>
              <code className="tg-address">
                <b>{domain}</b>
              </code>
            </button>
            <button className="tg-link" onClick={() => edit(domain)}>
              修改
            </button>
            <button onClick={() => remove(domain)}>移除</button>
          </div>
        ))}
      </div>
      <p role="status">{status}</p>
      {editing !== null && (
        <Modal close={close} title="域名标签">
          <div className="tg-scroll">
            <header className="tg-compact">
              <TagIllustration mood="look" />
              <h2>{editing ? '修改' : '新增'}域名标签</h2>
            </header>
            {!editing && (
              <>
                <input
                  placeholder="粘贴网址或输入域名"
                  aria-label="域名或网址"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                />
                <button className="tg-link" onClick={() => setPick(!pick)}>
                  从已打开的网页选择
                </button>
                {pick && (
                  <PagePicker
                    tabs={tabs}
                    single
                    onPick={([url]) => {
                      setInput(url);
                      setPick(false);
                    }}
                  />
                )}
              </>
            )}
            {host && isTagHost(host) ? (
              <>
                {!editing && hosts[host]?.tag && <p>该域名已有标签，保存将更新它。</p>}
                <DomainTagForm
                  key={host}
                  host={host}
                  tag={hosts[host]?.tag}
                  onCancel={close}
                  onDone={() => {
                    close();
                    search('');
                    report('域名标签已保存');
                  }}
                />
              </>
            ) : (
              input && <p>请输入有效的 HTTP 或 HTTPS 网址。</p>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
