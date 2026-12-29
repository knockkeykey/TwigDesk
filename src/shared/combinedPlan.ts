import type { AiOrganizeSection, AiSuggestion, CleanupCandidateCategory, TabNode, Workspace } from './types';
import { sectionParents, type AiLayout } from './aiPlan';

export interface CombinedChoice extends AiSuggestion {
  category: CleanupCandidateCategory | 'ai';
  checked: boolean;
  keptTabId?: number;
}

export interface CombinedPlan {
  rebuild?: import('./rebuildTree').RebuildScope;
  planId: string;
  tabs: TabNode[];
  layout?: AiLayout;
  targets: Pick<Workspace, 'id' | 'name'>[];
  suggestions: CombinedChoice[];
  sections: AiOrganizeSection[];
  protectedCount: number;
  aiCleanup: boolean;
  aiOrganize: boolean;
  cleanupError?: string;
  organizeError?: string;
  cachedAt?: number;
}

// Filtering never mutates the editable draft. Unchecking restores the last
// user-selected group, parent and folder preference without another request.
export function retainedSections(draft: AiOrganizeSection[], hidden: Set<number>) {
  return draft.map(section => {
    const tabIds = section.tabIds.filter(id => !hidden.has(id));
    return { ...section, tabIds, parents: sectionParents({ ...section, tabIds }),
      wrapVirtual: tabIds.length > 1 && !!section.wrapVirtual };
  });
}

export function groupedPages(tabs: TabNode[], sections: AiOrganizeSection[], hidden: Set<number>) {
  const ids = new Set(sections.flatMap(group => group.tabIds));
  const children = new Map<number, number[]>();
  for (const t of tabs) {
    if (t.parentTabId === null || hidden.has(t.tabId)) continue;
    if (!children.has(t.parentTabId)) children.set(t.parentTabId, []);
    children.get(t.parentTabId)!.push(t.tabId);
  }
  for (const root of ids) for (const child of children.get(root) ?? []) ids.add(child);
  return ids;
}

export function mergeSections(groups: AiOrganizeSection[]) {
  const byTopic = new Map<string, AiOrganizeSection>();
  for (const group of groups) {
    const topic = group.title.normalize('NFKC').toLowerCase().replace(/[\s·/_-]/g, '');
    const key = group.destination ? 'ws:' + group.destination : 'topic:' + topic;
    const prev = byTopic.get(key);
    if (!prev) byTopic.set(key, { ...group, tabIds: [...group.tabIds] });
    else {
      prev.tabIds.push(...group.tabIds);
      prev.parents = { ...prev.parents, ...group.parents };
      prev.wrapVirtual ||= group.wrapVirtual;
    }
  }
  return [...byTopic.values()];
}

export function planBatches<T>(items: T[], maxChars = 32000) {
  const batches: T[][] = [];
  let length = 0;
  for (const item of items) {
    const size = JSON.stringify(item).length + 1;
    if (!batches.length || length + size > maxChars || batches.at(-1)!.length >= 100) {
      batches.push([]);
      length = 0;
    }
    batches.at(-1)!.push(item);
    length += size;
  }
  return batches;
}
