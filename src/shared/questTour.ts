import { tr } from './i18n';
import { driver } from 'driver.js';
import 'driver.js/dist/driver.css';
import { prefersReducedMotion } from './motion';
import { questTitles, type Quest } from './quests';
import './questTour.css';

// The app decides which operation is available. Driver owns the spotlight,
// accessible popover, scrolling and interrupted transitions between controls.
export function createQuestTour(id: Quest, close: () => void) {
  const tour = driver({
    animate: !prefersReducedMotion(),
    duration: 400,
    overlayColor: '#0c1b32',
    overlayOpacity: 0.35,
    stagePadding: 4,
    stageRadius: 9,
    popoverOffset: 10,
    popoverClass: 'quest-popover',
    focus: 'none',
    allowKeyboardControl: false,
    allowPageInteraction: true,
    allowScroll: true,
    overlayClickBehavior: 'none',
    scrollIntoView: { block: 'nearest', inline: 'nearest' },
    onCloseClick: close,
    closeBtnLabel: tr("结束引导"),
  });
  return {
    show(element: HTMLElement, instruction: string, step: number, total: number) {
      tour.highlight({
        element,
        popover: {
          title: `${step} / ${total}　${questTitles[id]}`,
          instruction,
          showButtons: ['close'],
          side: 'bottom',
          align: 'center',
        },
      });
    },
    destroy: tour.destroy,
  };
}
