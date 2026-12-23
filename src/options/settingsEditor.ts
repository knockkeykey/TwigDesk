import { tr } from '../shared/i18n';
import { clone } from '../shared/history';
import type { Settings } from '../shared/types';

/** Keep writes ordered when several controls change quickly. */
export class SettingsEditor {
  current: Settings;
  private confirmed: Settings;
  private revision = 0;
  private pending: Promise<void> = Promise.resolve();

  constructor(
    initial: Settings,
    private write: (settings: Settings, preserveAnalytics: boolean) => Promise<void>,
    private publish: (settings: Settings) => void,
    private notify: (message: string) => void,
  ) {
    this.current = clone(initial);
    this.confirmed = clone(initial);
  }

  flush(): Promise<void> { return this.pending; }

  replace(settings: Settings): void {
    this.revision++;
    this.current = clone(settings);
    this.confirmed = clone(settings);
    this.publish(this.current);
  }

  update(settings: Settings): void {
    if (JSON.stringify(settings) === JSON.stringify(this.current)) return;
    const snapshot = clone(settings);
    const revision = ++this.revision;
    this.current = snapshot;
    this.publish(snapshot);
    this.pending = this.pending.then(async () => {
      await this.write(snapshot, snapshot.analyticsEnabled === this.confirmed.analyticsEnabled);
      this.confirmed = snapshot;
      if (revision === this.revision) this.notify(tr("设置已保存"));
    }).catch(() => {
      // A newer full snapshot may still succeed; only roll back the latest failure.
      if (revision !== this.revision) return;
      this.replace(this.confirmed);
      this.notify(tr("设置未能生效，已恢复上次成功的状态"));
    });
  }
}
