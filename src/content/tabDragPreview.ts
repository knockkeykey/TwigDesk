// The side panel cannot paint outside its viewport. Show a miniature window on the
// adjacent page for the lifetime of the drag, without exposing the source title or URL.
export function showTabDragPreview(port: chrome.runtime.Port) {
  if (port.name !== 'tab-drag-preview') return;
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = `
    all:initial!important;position:fixed!important;inset:0!important;overflow:clip!important;
    pointer-events:none!important;z-index:2147483647!important;`;
  const shadow = host.attachShadow({ mode: 'closed' });
  const preview = document.createElement('div');
  preview.style.cssText = `
    position:absolute;top:0;left:0;width:142px;height:78px;border-radius:10px;
    background:linear-gradient(#e4edff 18px, #fffffffa 18px);
    box-shadow:0 10px 28px #132a5038,0 0 0 1px #3478f6aa;
    color:#1764d7;font:500 13px/60px -apple-system,BlinkMacSystemFont,sans-serif;
    text-align:center;pointer-events:none;will-change:translate;transform-origin:top left;`;
  const bar = document.createElement('div');
  bar.style.cssText = 'height:18px;padding-left:9px;text-align:left;color:#799ace;font:16px/16px sans-serif;letter-spacing:2px';
  bar.textContent = '•••';
  const label = document.createTextNode('');
  preview.append(bar, label);
  shadow.append(preview);

  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let exiting = false;
  port.onMessage.addListener(point => {
    if (point === 'detach') {
      if (!reduce && host.isConnected) {
        exiting = true;
        const exit = preview.animate([{ opacity: 1, scale: '1' }, { opacity: 0, scale: '1.32' }],
          { duration: 150, easing: 'ease-out', fill: 'forwards' });
        exit.onfinish = exit.oncancel = () => host.remove();
      }
      return;
    }
    if (!point) {
      host.remove();
      return;
    }
    label.data = point.label;
    // Distances are measured from the shared edge, so either panel alignment works.
    const zoom = window.devicePixelRatio / point.dpr;
    const x = (point.x < 0 ? innerWidth * zoom : 0) + point.x;
    const y = point.y - (point.height - innerHeight * zoom) / 2;
    const left = Math.max(8, Math.min(x - 71, innerWidth * zoom - 150));
    const top = Math.max(8, Math.min(y + 14, innerHeight * zoom - 86));
    preview.style.translate = `${left / zoom}px ${top / zoom}px`;
    preview.style.transform = `scale(${1 / zoom})`;
    if (!host.isConnected) {
      document.documentElement.append(host);
      if (!reduce) {
        preview.animate([{ opacity: 0, scale: '0.9' }, { opacity: 1, scale: '1' }],
          { duration: 140, easing: 'ease-out' });
      }
    }
  });
  port.onDisconnect.addListener(() => {
    if (!exiting) host.remove();
  });
}
