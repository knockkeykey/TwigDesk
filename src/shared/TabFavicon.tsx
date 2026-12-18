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

function localFavicon(pageUrl: string) {
  if (!/^https?:\/\//i.test(pageUrl) || !globalThis.chrome?.runtime?.getURL) return;
  return chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(pageUrl)}&size=32`);
}

// Linearize sRGB so saturated colors such as red are not mistaken for black.
const linear = Array.from({ length: 256 }, (_, channel) => {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
});

// Sample once on load. CSS handles theme changes without reading pixels again.
function iconTone(image: HTMLImageElement) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 16;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return 'original';
  context.drawImage(image, 0, 0, 16, 16);
  const pixels = context.getImageData(0, 0, 16, 16).data;
  let visible = 0, light = 0, dark = 0, colored = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = pixels[i + 3];
    if (alpha < 32) continue;
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    const luminance = 0.2126 * linear[r] + 0.7152 * linear[g] + 0.0722 * linear[b];
    visible += alpha;
    // Roughly 2.3:1 or less against the light / dark theme surfaces.
    if (luminance >= 0.41) light += alpha;
    if (luminance <= 0.10) dark += alpha;
    if (Math.max(r, g, b) - Math.min(r, g, b) > 16) colored += alpha;
  }
  if (!visible) return 'empty';
  // Keep icons with their own contrasting details intact.
  const tone = light >= visible * 0.85 ? 'light' : dark >= visible * 0.85 ? 'dark' : null;
  if (!tone) return 'original';
  return colored > visible * 0.02 ? `color-${tone}` : tone;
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
