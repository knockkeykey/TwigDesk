import type { DroppedImage } from '../background/ballImages';

export type Drop = { url: string } | { images: Promise<DroppedImage[]> };

async function dataURL(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

// Copy drag data synchronously. The browser revokes access to DataTransfer after drop.
export function readDrop(data: DataTransfer, sourceImage: string): Drop | undefined {
  const files = [...data.files].filter(file => file.type.startsWith('image/'));
  if (files.length) return { images: Promise.all(files.map(async file =>
    ({ name: file.name, src: await dataURL(file) }))).catch(() => []) };

  const link = data.getData('text/uri-list').split(/\r?\n/).find(line => line && !line.startsWith('#'))
    || data.getData('text/plain').trim();
  // Images inside anchors often expose the enclosing link as their URI.
  let src = sourceImage;
  if (!src && data.types.includes('text/html')) {
    const html = new DOMParser().parseFromString(data.getData('text/html'), 'text/html');
    src = html.querySelector('img')?.getAttribute('src') ?? '';
  }
  if (src || /^data:image\//i.test(link)) {
    const images = (async () => {
      const url = new URL(src || link, location.href);
      if (url.protocol === 'blob:') return [{ src: await dataURL(await (await fetch(url)).blob()) }];
      return [{ src: url.href }];
    })().catch(() => []);
    return { images };
  }
  if (/^https?:\/\//i.test(link)) return { url: link };
}
