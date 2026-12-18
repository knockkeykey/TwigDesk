import { useEffect, useState } from 'react';
import { guideChannel, type GuideProgress, type GuideSession } from '../shared/questGuide';
import type { Quest } from '../shared/quests';

type Guide = { windowId: number; id: GuideSession['id'] | 'panel'; token: string };

export function useQuestGuide(done: Set<Quest> | null) {
  const [guide, setGuide] = useState<Guide>();
  const [update, setUpdate] = useState<{ token: string; progress: GuideProgress }>();
  const complete = guide && done?.has(guide.id);
  useEffect(() => {
    if (complete) setGuide(undefined);
  }, [complete]);

  useEffect(() => {
    setUpdate(undefined);
    if (!guide) return;
    document.querySelector(`[data-quest="${guide.id}"]`)?.scrollIntoView({ block: 'nearest' });
    if (guide.id === 'panel') return;
    const { id, token, windowId } = guide;
    const start = () => channel.send({ type: 'start', session: { id, token } });
    const channel = guideChannel(windowId, message => {
      switch (message.type) {
        case 'ready': start(); break;
        case 'closed': setUpdate(undefined); break;
        case 'start':
          if (message.session.token !== token) setGuide(undefined);
          break;
        case 'progress':
          if (message.token === token) setUpdate(message);
          break;
        case 'stop':
          if (message.token === token) setGuide(undefined);
      }
    });
    const stop = () => channel.send({ type: 'stop', token });
    start();
    window.addEventListener('pagehide', stop);
    return () => {
      window.removeEventListener('pagehide', stop);
      stop();
      channel.close();
    };
  }, [guide]);

  const progress = update?.token === guide?.token ? update?.progress : undefined;
  return { guide: guide?.id, progress, setGuide };
}
