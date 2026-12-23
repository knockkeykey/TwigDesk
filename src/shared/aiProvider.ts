import { language } from './i18n';
import type { AiProviderPreset, Settings } from './types';

export function recommendedAiProvider() {
  return language.startsWith('zh') ? 'deepseek' : 'openai';
}

function hasConnectionSettings(settings: Partial<Settings>) {
  return [settings.deepseekApiKey, settings.aiBaseUrl, settings.aiModel]
    .some(value => typeof value === 'string' && value.trim());
}

export function aiProviderFor(settings?: Partial<Settings> | null): AiProviderPreset {
  if (!settings) return recommendedAiProvider();
  const provider = settings.aiProvider;
  if (provider === 'ollama' || provider === 'custom') return provider;
  if ((settings.aiProviderAuto || !provider) && !hasConnectionSettings(settings)) return recommendedAiProvider();
  // Keys saved before multiple providers were supported belong to DeepSeek.
  return provider === 'openai' ? provider : 'deepseek';
}

export function migrateAiProvider(saved: Partial<Settings>) {
  // Old installs saved DeepSeek before the user opened AI settings. Explicit
  // selection in that UI also populated the URL and model.
  const provider = saved.aiProvider;
  const follow = saved.aiProviderAuto ?? (!provider || provider === 'deepseek');
  const aiProviderAuto = follow === true && (!provider || provider === 'deepseek' || provider === 'openai')
    && !hasConnectionSettings(saved);
  return { aiProvider: aiProviderAuto ? recommendedAiProvider() : aiProviderFor(saved), aiProviderAuto };
}

// Backups omit credentials. A restored recommendation must never redirect a local key.
export function localAiConnection(settings: Settings): Partial<Settings> {
  const { deepseekApiKey, aiBaseUrl, aiModel } = settings;
  if (!deepseekApiKey?.trim()) return {};
  return { deepseekApiKey, aiProvider: aiProviderFor(settings), aiProviderAuto: false, aiBaseUrl, aiModel };
}
