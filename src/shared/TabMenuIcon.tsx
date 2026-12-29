import {
  Copy, CornerDownRight, Link2, Palette, Pencil, Plus, RectangleHorizontal, Replace,
  RotateCcw, Rows2, SmilePlus, Sparkles, Tag, X, type LucideIcon,
} from 'lucide-react';
import type { IconName } from './iconMotion';

// Both the live menu and its preview use the same artwork and motion keys.
export const tabMenuIcons = {
  add: Plus, child: CornerDownRight, sibling: Rows2, parent: RectangleHorizontal,
  replace: Replace, copy: Copy, link: Link2, ai: Sparkles, pencil: Pencil,
  restore: RotateCcw, tags: Tag, emoji: SmilePlus, appearance: Palette, close: X,
} satisfies Partial<Record<IconName, LucideIcon>>;

export function TabMenuIcon({ name }: { name: keyof typeof tabMenuIcons }) {
  const Icon = tabMenuIcons[name];
  return <Icon data-hover-icon={name} size={13} aria-hidden="true" />;
}
