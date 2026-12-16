import React, { useEffect, useState } from 'react';
import { getDomainLabel } from '../../shared/url';
import { TabPopover } from './TabPopover';

export function TabDetails({ anchor, title, url, path, notes, onClose, display, custom }: {
  anchor: HTMLElement;
  title: string;
  display?: string;
  custom?: boolean;
  url: string;
  path: string;
  notes: string[];
  onClose: () => void;
}) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timeout = window.setTimeout(() => {
      if (anchor.isConnected && anchor.matches(':hover, :focus-visible')) setVisible(true);
    }, 500);
    const dismiss = () => onClose();
    const events = ['pointerdown', 'scroll', 'dragstart', 'keydown', 'contextmenu', 'tabspace-menu-open'];
    for (const event of events) document.addEventListener(event, dismiss, true);
    window.addEventListener('blur', dismiss);
    return () => {
      window.clearTimeout(timeout);
      for (const event of events) document.removeEventListener(event, dismiss, true);
      window.removeEventListener('blur', dismiss);
    };
  }, [anchor, onClose]);

  if (!visible) return null;
  const domain = getDomainLabel(url);
  return (
    <TabPopover anchor={anchor} role="tooltip" label={title} autoFocus={false}
      className="tab-details" onClose={onClose}>
      {display ? <><strong>{display}</strong><span>{custom ? '自定义标题' : 'AI 精简'} · 原始标题</span><span>{title}</span></> : <strong>{title}</strong>}
      {domain && <bdi>{domain}</bdi>}
      {url && url !== title && <span className="tab-details-url"><bdi>{url}</bdi></span>}
      {notes.map(note => <span key={note}>{note}</span>)}
      {path && <span className="tab-details-path">{path}</span>}
    </TabPopover>
  );
}
