import { useEffect, useRef, useState } from 'react';
import { quests, questKey, type Quest } from './quests';

export function useQuests() {
  const [done, setDone] = useState<Set<Quest> | null>(null);
  const [error, setError] = useState(false);
  const previous = useRef<Set<Quest> | null>(null);
  const [reward, setReward] = useState<Quest>();
  useEffect(() => {
    if (!globalThis.chrome?.storage?.local) return;
    let active = true;
    const read = () => chrome.storage.local.get(quests.map(questKey)).then(values => {
      if (!active) return;
      const next = new Set(quests.filter(id => values[questKey(id)] === true));
      const last = previous.current;
      previous.current = next;
      const earned = last && quests.find(id => next.has(id) && !last.has(id));
      setDone(next);
      if (earned) setReward(earned);
      setError(false);
    }).catch(() => { if (active) setError(true); });
    const changed = (changes: Record<string, chrome.storage.StorageChange>) => {
      if (quests.some(id => questKey(id) in changes)) void read();
    };
    chrome.storage.local.onChanged.addListener(changed);
    void read();
    return () => {
      active = false;
      chrome.storage.local.onChanged.removeListener(changed);
    };
  }, []);
  useEffect(() => {
    if (!reward) return;
    const timer = setTimeout(() => setReward(undefined), 2800);
    return () => clearTimeout(timer);
  }, [reward]);
  return { done, error, reward };
}
