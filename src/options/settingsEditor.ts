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
    private write: (settings: Settings, preserveAnalytics: boolean, preserveAiEnabled: boolean) => Promise<void>,
    private publish: (settings: Settings) => void,
    private notify: (message: string) => void,
  ) {
    this.current = clone(initial);
    this.confirmed = clone(initial);
  }

  flush(): Promise<void> { return this.pending; }

  // Apply broadcasts from another settings tab without interrupting an edit in progress.
  syncAiSettings(settings: Settings) {
    // Never mix a new endpoint with a credential still being edited.
    const connection = ['aiProvider', 'aiProviderAuto', 'aiBaseUrl', 'aiModel', 'deepseekApiKey'] as const;
    const editingConnection = connection.some(key => this.current[key] !== this.confirmed[key]);
    const keys = ['aiEnabled', ...(editingConnection ? [] : connection),
      'cleanupUseAi', 'organizeUseAi', 'organizeMoveToWorkspaces', 'aiReadPageHeading', 'aiReading',
      'aiExcludedSites', 'aiAutoNameVirtualTab', 'aiOrganizeVirtualFolder', 'aiSemanticSearch'] as const;
    const changes = keys.filter(key => this.current[key] === this.confirmed[key] && settings[key] !== this.current[key]);
    if (!changes.length) return;
    const patch = Object.fromEntries(changes.map(key => [key, settings[key]]));
    this.confirmed = { ...this.confirmed, ...patch };
    this.current = { ...this.current, ...patch };
    this.publish(this.current);
  }

  replace(settings: Settings): void {
    this.revision++;
    this.current = clone(settings);
    this.confirmed = clone(settings);
    this.publish(this.current);
  }

  update(settings: Settings): void {
    if (JSON.stringify(settings) === JSON.stringify(this.current)) return;
    const snapshot = clone(settings);
    const preserveAiEnabled = snapshot.aiEnabled === this.current.aiEnabled;
    const revision = ++this.revision;
    this.current = snapshot;
    this.publish(snapshot);
    this.pending = this.pending.then(async () => {
      await this.write(snapshot, snapshot.analyticsEnabled === this.confirmed.analyticsEnabled, preserveAiEnabled);
      this.confirmed = preserveAiEnabled ? { ...snapshot, aiEnabled: this.confirmed.aiEnabled }
        : { ...this.confirmed, aiEnabled: snapshot.aiEnabled };
      if (revision === this.revision) this.notify(tr("设置已保存"));
    }).catch(() => {
      // A newer full snapshot may still succeed; only roll back the latest failure.
      if (revision !== this.revision) return;
      this.replace(this.confirmed);
      this.notify(tr("设置未能生效，已恢复上次成功的状态"));
    });
  }
}
