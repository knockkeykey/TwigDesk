import { deleteImageBlobs, stageImage } from '../shared/imageStash';
import type { RuntimeMessage, StashedImage } from '../shared/types';
import { ungroupedKey } from '../shared/workspaceExpansion';

export interface DroppedImage { src: string; name?: string }

// Web images may be cross-origin. Only retrieve them after a trusted drop, without
// cookies or a referrer. Local files and page-scoped Blob URLs arrive as data URLs.
async function readImage({ src, name }: DroppedImage) {
  const url = new URL(src);
  if (!['http:', 'https:'].includes(url.protocol) && !/^data:image\//i.test(src)) throw Error();
  const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw Error();
  const blob = await response.blob();
  if (!blob.type.startsWith('image/')) throw Error();
  const bitmap = await createImageBitmap(blob);
  bitmap.close();
  const file = name || (url.protocol !== 'data:' && url.pathname.split('/').pop()) ||
    'TwigDesk.' + blob.type.slice(6).split('+')[0];
  return stageImage(blob, file.slice(0, 255));
}

export async function stashDrop(images: DroppedImage[], target: string | null, windowId: number, create: string | undefined,
  run: (message: RuntimeMessage) => Promise<unknown>) {
  const staged: StashedImage[] = [];
  try {
    for (const image of images) staged.push(await readImage(image));
    const result = await run({ type: 'ADD_STASH_IMAGES', workspaceId: target ?? ungroupedKey(windowId),
      images: staged, drop: { windowId, create } }) as { ok: boolean };
    if (result.ok) return true;
  } catch { /* Roll back any files staged before a failed download. */ }
  await deleteImageBlobs(staged.map(image => image.id)).catch(() => {});
  return false;
}
