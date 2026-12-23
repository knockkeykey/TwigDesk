import { tr } from './i18n';
import { workspaceForEdit } from './defaultWorkspace';
import type { AppState, RuntimeMessage, StashedImage } from './types';

interface ImageRecord { id: string; blob: Blob; pendingUntil: number }
const DATABASE = 'tabspace-images-v1';
const STORE = 'images';
let database: Promise<IDBDatabase> | undefined;

function openDatabase(): Promise<IDBDatabase> {
  if (!database) {
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DATABASE, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' });
      request.onerror = () => reject(request.error ?? new Error(tr("无法打开图片存储")));
      request.onblocked = () => reject(new Error(tr("图片存储正在升级，请关闭其他 TwigDesk 页面后重试")));
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); database = undefined; };
        resolve(db);
      };
    }).catch(error => { database = undefined; throw error; });
  }
  return database;
}

async function transaction<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const request = action(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error ?? request.error ?? new Error(tr("图片保存失败")));
    tx.onerror = () => {}; // onabort reports the final transaction result.
  });
}

export async function getStashedImage(id: string): Promise<Blob> {
  const record = await transaction<ImageRecord | undefined>('readonly', store => store.get(id));
  if (!record) throw new Error(tr("未找到本机图片，请从完整备份恢复"));
  return record.blob;
}

export async function deleteImageBlobs(ids: string[]): Promise<void> {
  if (!ids.length) return;
  await transaction('readwrite', store => {
    for (const id of ids) store.delete(id);
    return store.count();
  });
}

export function collectStashedImages(...roots: unknown[]): Map<string, StashedImage> {
  const images = new Map<string, StashedImage>();
  const visit = (value: unknown) => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) { value.forEach(visit); return; }
    for (const [key, child] of Object.entries(value)) {
      if (key === 'stashedImages' && Array.isArray(child)) {
        for (const image of child) {
          if (image && typeof image.id === 'string') images.set(image.id, image);
        }
      } else visit(child);
    }
  };
  roots.forEach(visit);
  return images;
}

function validImage(image: StashedImage): boolean {
  return Boolean(image && typeof image.id === 'string' && image.id &&
    typeof image.name === 'string' && /^image\/[a-z0-9.+-]+$/i.test(image.type) &&
    Number.isFinite(image.size) && image.size > 0 && Number.isFinite(image.createdAt));
}

export async function stageImage(blob: Blob, name: string): Promise<StashedImage> {
  const image: StashedImage = { id: `img_${crypto.randomUUID()}`, name, type: blob.type,
    size: blob.size, createdAt: Date.now() };
  if (!validImage(image)) throw new Error(tr("请选择有效的图片文件"));
  // A lease protects uploads while they await registration in the background queue.
  await transaction('readwrite', store => store.add({ id: image.id, blob, pendingUntil: Date.now() + 3600_000 }));
  return image;
}

export async function commitImageBlobs(images: StashedImage[]): Promise<void> {
  for (const image of images) {
    if (!validImage(image)) throw new Error(tr("图片信息无效"));
    const blob = await getStashedImage(image.id);
    if (blob.size !== image.size || blob.type !== image.type) throw new Error(tr("图片文件不完整，请重新添加"));
  }
  if (images.length) await transaction('readwrite', store => {
    // Update leases inside the transaction, without loading/copying image bytes again.
    for (const image of images) {
      const request = store.get(image.id);
      request.onsuccess = () => { if (request.result) store.put({ ...request.result, pendingUntil: 0 }); };
    }
    return store.count();
  });
}

export async function pruneImageBlobs(...roots: unknown[]): Promise<void> {
  const retained = collectStashedImages(...roots);
  await transaction('readwrite', store => {
    const cursor = store.openCursor();
    cursor.onsuccess = () => {
      const entry = cursor.result;
      if (!entry) return;
      const record = entry.value as ImageRecord;
      if (!retained.has(record.id) && record.pendingUntil <= Date.now()) entry.delete();
      entry.continue();
    };
    return cursor;
  });
}

type StashMessage = Extract<RuntimeMessage, { type: 'ADD_STASH_IMAGES' | 'DELETE_STASH_IMAGE' }>;
export async function updateImageStash(state: AppState, msg: StashMessage, persist: () => Promise<void>) {
  const workspace = workspaceForEdit(state, msg.workspaceId);
  if (!workspace) return { ok: false, error: tr("工作区已不存在，图片未保存") };
  const previous = workspace.stashedImages;
  const previousEnabled = workspace.todosEnabled;
  const updatedAt = workspace.updatedAt;
  try {
    if (msg.type === 'ADD_STASH_IMAGES') {
      if (!Array.isArray(msg.images) || !msg.images.length) throw new Error(tr("没有可保存的图片"));
      await commitImageBlobs(msg.images);
      const existing = new Set((previous ?? []).map(image => image.id));
      workspace.todosEnabled = true;
      workspace.stashedImages = [...(previous ?? []), ...msg.images.filter(image => !existing.has(image.id))];
    } else {
      workspace.stashedImages = (previous ?? []).filter(image => image.id !== msg.imageId);
    }
    workspace.updatedAt = Date.now();
    await persist(); // Acknowledgement means both image bytes and references are durable.
    return { ok: true };
  } catch (error) {
    workspace.todosEnabled = previousEnabled;
    workspace.stashedImages = previous;
    workspace.updatedAt = updatedAt;
    return { ok: false, error: error instanceof Error ? error.message : tr("图片保存失败，请重试") };
  }
}

function blobDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error(tr("无法读取备份图片")));
    reader.readAsDataURL(blob);
  });
}

export async function inspectStashedImages(...roots: unknown[]): Promise<string[]> {
  const missing: string[] = [];
  for (const image of collectStashedImages(...roots).values()) {
    try {
      const blob = await getStashedImage(image.id);
      if (!validImage(image) || blob.size !== image.size || blob.type !== image.type) missing.push(image.id);
    } catch { missing.push(image.id); }
  }
  return missing;
}

export async function exportImageBackup<T extends object>(state: T, allowMissing = false): Promise<T & {
  stashedImageData: Record<string, string>; missingImages: string[];
}> {
  const stashedImageData: Record<string, string> = Object.create(null);
  const missingImages: string[] = [];
  for (const image of collectStashedImages(state).values()) {
    try {
      const blob = await getStashedImage(image.id);
      if (blob.size !== image.size || blob.type !== image.type) throw new Error(tr("原图不完整"));
      stashedImageData[image.id] = await blobDataUrl(blob);
    } catch (error) {
      if (!allowMissing) throw error;
      missingImages.push(image.id);
    }
  }
  return { ...state, stashedImageData, missingImages };
}

export async function prepareImageBackup<T = AppState>(payload: unknown, allowMissing = false): Promise<{ payload: T; stagedIds: string[] }> {
  if (!payload || typeof payload !== 'object') throw new Error(tr("无效的备份文件"));
  const copy = JSON.parse(JSON.stringify(payload)) as { stashedImageData?: Record<string, string> };
  const replacements = new Map<string, StashedImage>();
  const stagedIds: string[] = [];
  try {
    for (const image of collectStashedImages(copy).values()) {
      if (!validImage(image)) { if (allowMissing) continue; throw new Error(tr("备份中的图片信息无效")); }
      const encoded = copy.stashedImageData?.[image.id];
      if (typeof encoded !== 'string' || !encoded.startsWith(`data:${image.type};base64,`)) {
        if (allowMissing) {
          // Use a fresh ID even for missing originals; never borrow an unrelated local image.
          replacements.set(image.id, { ...image, id: `img_missing_${crypto.randomUUID()}` });
          continue;
        }
        throw new Error(tr("备份缺少原图，请使用包含图片的完整备份"));
      }
      const binary = atob(encoded.slice(encoded.indexOf(',') + 1));
      const blob = new Blob([Uint8Array.from(binary, char => char.charCodeAt(0))], { type: image.type });
      if (blob.size !== image.size) throw new Error(tr("备份中的图片文件不完整"));
      // Imported IDs never overwrite a live image or one retained in history.
      const replacement = await stageImage(blob, image.name);
      stagedIds.push(replacement.id);
      replacements.set(image.id, { ...replacement, createdAt: image.createdAt });
    }
    const remap = (value: any) => {
      if (!value || typeof value !== 'object') return;
      if (Array.isArray(value)) { value.forEach(remap); return; }
      for (const [key, child] of Object.entries(value)) {
        if (key === 'stashedImages' && Array.isArray(child)) value[key] = child.map(image => replacements.get(image.id) ?? image);
        else if (key !== 'stashedImageData') remap(child);
      }
    };
    remap(copy);
    delete copy.stashedImageData;
    return { payload: copy as T, stagedIds };
  } catch (error) {
    await deleteImageBlobs(stagedIds);
    throw error;
  }
}
