import { LanguageSelect } from '../shared/LanguageSelect';
import React, { useState } from 'react';
import { Languages } from 'lucide-react';
import { saveLanguage, tr } from '../shared/i18n';
import { SettingRowLead } from './SettingsParts';

export function LanguageSetting() {
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  async function save(value: string) {
    setSaving(true);
    setFailed(false);
    try {
      await saveLanguage(value);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="opt-card">
      <div className="opt-row">
        <SettingRowLead
          icon={<Languages size={17} />}
          title={<label htmlFor="interface-language">{tr('界面语言')}</label>}
          description={failed && <span role="alert">{tr('语言设置保存失败，请重试')}</span>}
        />
        <LanguageSelect id="interface-language" className="opt-select" disabled={saving}
          onChange={event => void save(event.currentTarget.value)} />
      </div>
    </div>
  );
}
