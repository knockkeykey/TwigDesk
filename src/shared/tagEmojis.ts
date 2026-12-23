import { tr } from './i18n';
export type TagEmojiCategoryId = 'status' | 'faces' | 'hands';

export interface TagEmojiDef {
  id: string;
  label: string;
  category: TagEmojiCategoryId;
}

export interface TagEmojiCategory {
  id: TagEmojiCategoryId;
  label: string;
  iconId: string;
  items: TagEmojiDef[];
}

export const TAG_EMOJI_CATEGORIES: TagEmojiCategory[] = [
  {
    id: 'status',
    get label() { return tr("状态"); },
    iconId: 'fire',
    items: [
      { id: 'fire', get label() { return tr("紧急 / 热门"); }, category: 'status' },
      { id: 'check-mark-button', get label() { return tr("已完成"); }, category: 'status' },
      { id: 'star', get label() { return tr("重点"); }, category: 'status' },
      { id: 'eyes', get label() { return tr("关注中"); }, category: 'status' },
      { id: 'pushpin', get label() { return tr("固定"); }, category: 'status' },
      { id: 'construction', get label() { return tr("进行中"); }, category: 'status' },
      { id: 'light-bulb', get label() { return tr("灵感"); }, category: 'status' },
      { id: 'high-voltage', get label() { return tr("高优"); }, category: 'status' },
      { id: 'red-exclamation-mark', get label() { return tr("重要提醒"); }, category: 'status' },
      { id: 'red-question-mark', get label() { return tr("待确认"); }, category: 'status' },
      { id: 'bullseye', get label() { return tr("目标"); }, category: 'status' },
      { id: 'bookmark', get label() { return tr("稍后读"); }, category: 'status' },
      { id: 'alarm-clock', get label() { return tr("限时提醒"); }, category: 'status' },
      { id: 'rocket', get label() { return tr("上线 / 冲刺"); }, category: 'status' },
      { id: 'bug', get label() { return tr("缺陷 / Bug"); }, category: 'status' },
      { id: 'wrench', get label() { return tr("调试 / 修复"); }, category: 'status' },
      { id: 'memo', get label() { return tr("笔记 / 文档"); }, category: 'status' },
      { id: 'locked', get label() { return tr("隐私 / 锁定"); }, category: 'status' },
    ],
  },
  {
    id: 'faces',
    get label() { return tr("表情"); },
    iconId: 'grinning-face-with-smiling-eyes',
    items: [
      { id: 'slightly-smiling-face', get label() { return tr("微笑"); }, category: 'faces' },
      { id: 'smiling-face-with-smiling-eyes', get label() { return tr("开心"); }, category: 'faces' },
      { id: 'grinning-face-with-smiling-eyes', get label() { return tr("大笑"); }, category: 'faces' },
      { id: 'smiling-face-with-heart-eyes', get label() { return tr("喜欢"); }, category: 'faces' },
      { id: 'flushed-face', get label() { return tr("惊讶"); }, category: 'faces' },
      { id: 'smiling-face-with-sunglasses', get label() { return tr("酷"); }, category: 'faces' },
      { id: 'grinning-face-with-sweat', get label() { return tr("汗颜"); }, category: 'faces' },
      { id: 'loudly-crying-face', get label() { return tr("大哭"); }, category: 'faces' },
      { id: 'relieved-face', get label() { return tr("释然"); }, category: 'faces' },
      { id: 'thinking-face', get label() { return tr("思考"); }, category: 'faces' },
      { id: 'sleeping-face', get label() { return tr("稍后 / 休眠"); }, category: 'faces' },
      { id: 'grinning-squinting-face', get label() { return tr("爆笑"); }, category: 'faces' },
      { id: 'partying-face', get label() { return tr("庆祝"); }, category: 'faces' },
      { id: 'face-with-tears-of-joy', get label() { return tr("笑哭"); }, category: 'faces' },
      { id: 'exploding-head', get label() { return tr("震撼"); }, category: 'faces' },
      { id: 'face-screaming-in-fear', get label() { return tr("惊恐"); }, category: 'faces' },
      { id: 'face-with-spiral-eyes', get label() { return tr("晕眩"); }, category: 'faces' },
      { id: 'pouting-face', get label() { return tr("生气"); }, category: 'faces' },
    ],
  },
  {
    id: 'hands',
    get label() { return tr("手势"); },
    iconId: 'thumbs-up',
    items: [
      { id: 'thumbs-up', get label() { return tr("点赞"); }, category: 'hands' },
      { id: 'clapping-hands', get label() { return tr("鼓掌"); }, category: 'hands' },
      { id: 'waving-hand', get label() { return tr("打招呼"); }, category: 'hands' },
      { id: 'ok-hand', label: 'OK', category: 'hands' },
      { id: 'victory-hand', get label() { return tr("胜利"); }, category: 'hands' },
      { id: 'folded-hands', get label() { return tr("拜托 / 感谢"); }, category: 'hands' },
      { id: 'handshake', get label() { return tr("合作"); }, category: 'hands' },
      { id: 'call-me-hand', label: '666', category: 'hands' },
      { id: 'index-pointing-up', get label() { return tr("注意"); }, category: 'hands' },
      { id: 'raising-hands', get label() { return tr("欢呼"); }, category: 'hands' },
      { id: 'flexed-biceps', get label() { return tr("加油"); }, category: 'hands' },
      { id: 'writing-hand', get label() { return tr("记录"); }, category: 'hands' },
      { id: 'party-popper', get label() { return tr("礼花"); }, category: 'hands' },
      { id: 'fireworks', get label() { return tr("烟花"); }, category: 'hands' },
      { id: 'sparkles', get label() { return tr("闪亮"); }, category: 'hands' },
      { id: 'hundred-points', get label() { return tr("满分"); }, category: 'hands' },
      { id: 'trophy', get label() { return tr("奖杯"); }, category: 'hands' },
      { id: 'wrapped-gift', get label() { return tr("礼物"); }, category: 'hands' },
    ],
  },
];

export const ALL_TAG_EMOJIS: TagEmojiDef[] = TAG_EMOJI_CATEGORIES.flatMap((c) => c.items);

export const TAG_EMOJI_BY_ID: Record<string, TagEmojiDef> = Object.fromEntries(
  ALL_TAG_EMOJIS.map((item) => [item.id, item])
);

export const DEFAULT_RECENT_TAG_EMOJIS: string[] = [
  'fire',
  'check-mark-button',
  'star',
  'eyes',
  'thumbs-up',
  'party-popper',
];

export const MAX_RECENT_TAG_EMOJIS = 6;

export function isValidTagEmojiId(id: unknown): id is string {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(TAG_EMOJI_BY_ID, id);
}

export function normalizeTagEmojiId(id: unknown): string | null {
  return isValidTagEmojiId(id) ? id : null;
}

export function pushRecentTagEmoji(recent: string[] | undefined, emojiId: string): string[] {
  if (!isValidTagEmojiId(emojiId)) {
    return (recent ?? []).filter(isValidTagEmojiId).slice(0, MAX_RECENT_TAG_EMOJIS);
  }
  const next = [emojiId, ...(recent ?? []).filter((id) => id !== emojiId && isValidTagEmojiId(id))];
  return next.slice(0, MAX_RECENT_TAG_EMOJIS);
}

export function getTagEmojiLabel(id: string): string {
  return TAG_EMOJI_BY_ID[id]?.label ?? id;
}

export function getTagEmojiUrl(id: string): string {
  const rel = `emojis/${id}.svg`;
  if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getURL === 'function') {
    try {
      return chrome.runtime.getURL(rel);
    } catch {
      // Fallback for non-extension / test contexts
    }
  }
  return `./${rel}`;
}
