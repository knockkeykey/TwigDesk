import { iconTone, localFavicon } from './favicon';
import React, { useState } from 'react';
import { Globe } from 'lucide-react';

interface TabFaviconProps {
  src?: string;
  pageUrl: string;
  className?: string;
  style?: React.CSSProperties;
  size?: number;
  fallback?: React.ReactNode;
}

function FaviconImage({ src, pageUrl, className, style, size = 15, fallback }: TabFaviconProps) {
  const [source, setSource] = useState(() => src || localFavicon(pageUrl));
  const [tone, setTone] = useState('original');

  function tryLocal() {
    const local = localFavicon(pageUrl);
    setSource(source === local ? undefined : local);
  }

  if (!source) {
    return <>{fallback ?? <Globe size={size} className={className} style={style} aria-hidden="true" />}</>;
  }

  return <img key={source} crossOrigin="anonymous" src={source} className={className} style={style}
    width={size} height={size} alt="" draggable={false} data-favicon-tone={tone}
    onError={tryLocal} onLoad={event => {
      try {
        const result = iconTone(event.currentTarget);
        if (result === 'empty') tryLocal();
        else setTone(result);
      } catch {
        // An unreadable remote image can still be available in Chrome's cache.
        tryLocal();
      }
    }} />;
}

export function TabFavicon(props: TabFaviconProps) {
  const src = props.src?.trim();
  return <FaviconImage key={`${props.pageUrl}\n${src || ''}`} {...props} src={src} />;
}
