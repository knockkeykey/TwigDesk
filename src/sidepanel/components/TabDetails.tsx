import { tr } from '../../shared/i18n';
import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, Globe } from 'lucide-react';
import { TabFavicon } from '../../shared/TabFavicon';
import { formatReadableUrl } from '../../shared/url';
import { TabPopover } from './TabPopover';

export async function copyUrlToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand('copy');
      textarea.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

export function TabDetails({
  anchor,
  title,
  url,
  favIconUrl,
  path,
  notes,
  onClose,
  onCardMouseEnter,
  onCardMouseLeave,
  display,
  custom,
}: {
  anchor: HTMLElement;
  title: string;
  display?: string;
  custom?: boolean;
  url: string;
  favIconUrl?: string;
  path: string;
  notes: string[];
  onClose: () => void;
  onCardMouseEnter?: () => void;
  onCardMouseLeave?: () => void;
}) {
  const [visible, setVisible] = useState(false);
  const [copied, setCopied] = useState(false);
  const copiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setCopied(false);
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  }, [url]);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      if (anchor.isConnected && anchor.matches(':hover, :focus-visible')) setVisible(true);
    }, 500);
    const dismiss = (event: Event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (event.type === 'pointerdown' && target?.closest('.tab-details')) return;
      if (event.type === 'keydown') {
        const keyEvent = event as KeyboardEvent;
        if (keyEvent.key !== 'Escape' && target?.closest('.tab-details')) return;
      }
      onClose();
    };
    const events = ['pointerdown', 'scroll', 'dragstart', 'keydown', 'contextmenu', 'tabspace-menu-open'];
    for (const event of events) document.addEventListener(event, dismiss, true);
    window.addEventListener('blur', dismiss);
    return () => {
      window.clearTimeout(timeout);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
      for (const event of events) document.removeEventListener(event, dismiss, true);
      window.removeEventListener('blur', dismiss);
    };
  }, [anchor, onClose]);

  if (!visible) return null;

  const heading = display || title;
  const showOriginal = Boolean(display && title && display !== title);
  const readableUrl = formatReadableUrl(url);
  const hasUrl = Boolean(url && (readableUrl.host || readableUrl.rest));
  const hasMeta = notes.length > 0 || Boolean(path);

  const handleCopyUrl = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const ok = await copyUrlToClipboard(url);
    if (!ok) return;
    setCopied(true);
    if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = window.setTimeout(() => {
      copiedTimerRef.current = null;
      setCopied(false);
    }, 1200);
  };

  return (
    <TabPopover
      anchor={anchor}
      role="tooltip"
      label={title}
      autoFocus={false}
      className="tab-details"
      onClose={onClose}
      onMouseEnter={onCardMouseEnter}
      onMouseLeave={onCardMouseLeave}
    >
      <div className="tab-details-head">
        <TabFavicon
          pageUrl={url}
          src={favIconUrl}
          className="tab-details-favicon"
          fallback={
            <span className="tab-details-favicon-fallback">
              <Globe size={11} />
            </span>
          }
        />
        <div className="tab-details-titles">
          <div className="tab-details-title-row">
            <strong className="tab-details-title" dir="auto">{heading}</strong>
            {display && (
              <span className={`tab-details-badge${custom ? ' is-custom' : ''}`}>
                {custom ? tr("自定义") : 'AI'}
              </span>
            )}
          </div>
          {showOriginal && (
            <span className="tab-details-original" dir="auto">{title}</span>
          )}
        </div>
      </div>

      {hasUrl && (
        <button
          type="button"
          className={`tab-details-url-bar${copied ? ' is-copied' : ''}`}
          title={copied ? tr("已复制链接") : tr("点击复制完整链接")}
          aria-label={copied ? tr("已复制链接") : tr("复制链接")}
          onClick={handleCopyUrl}
        >
          <span className="tab-details-url-text" dir="auto">
            {readableUrl.host && <bdi className="tab-details-host">{readableUrl.host}</bdi>}
            {readableUrl.rest && <bdi className="tab-details-url-rest">{readableUrl.rest}</bdi>}
          </span>
          <span className="tab-details-copy-icon" aria-hidden="true">
            {copied ? <Check size={12} /> : <Copy size={12} />}
          </span>
        </button>
      )}

      {hasMeta && (
        <div className="tab-details-meta">
          {notes.length > 0 && (
            <div className="tab-details-notes">
              {notes.map((note) => (
                <span key={note} className="tab-details-note">{note}</span>
              ))}
            </div>
          )}
          {path && <div className="tab-details-path">{path}</div>}
        </div>
      )}
    </TabPopover>
  );
}
