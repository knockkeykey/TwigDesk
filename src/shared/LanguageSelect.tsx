import React from 'react';
import { languagePreference, languages, tr, type Language, type LanguagePreference } from './i18n';
import globe from './flags/globe.svg';
import us from './flags/us.svg';
import cn from './flags/cn.svg';
import tw from './flags/tw.svg';
import es from './flags/es.svg';
import fr from './flags/fr.svg';
import jp from './flags/jp.svg';
import de from './flags/de.svg';
import br from './flags/br.svg';
import kr from './flags/kr.svg';
import ru from './flags/ru.svg';
import './languageSelect.css';

const flags: Record<LanguagePreference, [string, string]> = {
  auto: [globe, '🌐'],
  en: [us, '🇺🇸'],
  'zh-CN': [cn, '🇨🇳'],
  'zh-TW': [tw, '🇹🇼'],
  es: [es, '🇪🇸'],
  fr: [fr, '🇫🇷'],
  ja: [jp, '🇯🇵'],
  de: [de, '🇩🇪'],
  'pt-BR': [br, '🇧🇷'],
  ko: [kr, '🇰🇷'],
  ru: [ru, '🇷🇺'],
};

// Classic native pickers can only display text, so keep the emoji fallback.
const customPicker = typeof CSS !== 'undefined' && CSS.supports('appearance', 'base-select');
const flagStyle = (code: LanguagePreference) => ({
  '--language-flag': 'url("' + flags[code][0] + '")',
} as React.CSSProperties);

type Props = Pick<React.ComponentProps<'select'>, 'className' | 'id' | 'disabled' | 'onChange'>;

export function LanguageSelect({ className, ...props }: Props) {
  return (
    <select {...props} className={'language-select ' + className} value={languagePreference} style={flagStyle(languagePreference)}>
      <option value="auto" style={flagStyle('auto')}>
        {(customPicker ? '' : flags.auto[1] + ' ') + tr('自动跟随浏览器')}
      </option>
      {(Object.keys(languages) as Language[]).map(code =>
        <option key={code} value={code} lang={code} style={flagStyle(code)}>
          {customPicker ? languages[code] : flags[code][1] + ' ' + languages[code]}
        </option>
      )}
    </select>
  );
}
