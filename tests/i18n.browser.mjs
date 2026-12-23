// Build first. No preset language, real extension storage and an isolated profile.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchExtension, until } from './helpers/chromeExtension.mjs';

const profile = await mkdtemp(join(tmpdir(), 'twigdesk-language-'));
const launch = () => launchExtension(process.argv[2] || process.env.CHROME_BIN, profile,
  ['--window-size=1280,900', '--lang=fr', '--disable-renderer-backgrounding'], { language: null });
let browser;
try {
  browser = await launch();
  const options = await browser.page('options.html');
  const panel = await browser.page('sidepanel.html');
  await panel.cdp('Emulation.setDeviceMetricsOverride', { width: 320, height: 780, deviceScaleFactor: 1, mobile: false });
  const labels = {
    en: ['Language', 'Settings', 'Ungrouped', 'Getting started', 'Workspace 2'],
    'zh-CN': ['界面语言', '设置', '未分组', '新手任务', '工作区 2'],
    'zh-TW': ['介面語言', '設定', '未分組', '新手任務', '工作區 2'],
    es: ['Idioma', 'Ajustes', 'Sin agrupar', 'Primeros pasos', 'Espacio 2'],
    ja: ['言語', '設定', '未グループ化', 'はじめに', 'ワークスペース 2', '親子タブを自動でツリー化'],
    de: ['Sprache', 'Einstellungen', 'Nicht gruppiert', 'Erste Schritte', 'Arbeitsbereich 2', 'Verlinkte Tabs als Baum'],
    'pt-BR': ['Idioma', 'Configurações', 'Sem grupo', 'Primeiros passos', 'Espaço 2', 'Abas em árvore'],
    ko: ['언어', '설정', '그룹 없음', '시작하기', '워크스페이스 2', '관련 탭을 트리로'],
    ru: ['Язык', 'Настройки', 'Без группы', 'Первые шаги', 'Рабочая область 2', 'Вкладки в виде дерева'],
    fr: ['Langue', 'Paramètres', 'Non groupés', 'Premiers pas', 'Espace 2'],
  };
  const choose = async code => {
    await options.run(code => {
      const select = document.querySelector('#interface-language');
      select.value = code;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }, code);
  };
  const flagsMatch = page => page.run(count => {
    const select = document.querySelector('.language-select');
    if (!select || select.options.length !== count || select.options[0].value !== 'auto') return false;
    if (!CSS.supports('appearance', 'base-select')) {
      return select.options[0].textContent.startsWith('🌐 ') &&
        [...select.options].slice(1).every(option => /^\p{Regional_Indicator}{2} /u.test(option.textContent));
    }
    const icon = el => getComputedStyle(el, '::before').backgroundImage;
    const flags = [...select.options].map(icon);
    return !flags.includes('none') && new Set(flags).size === count && icon(select) === icon(select.selectedOptions[0]);
  }, Object.keys(labels).length + 1);
  const verify = async (code, preference = code) => {
    const [label, settings, ungrouped, quests] = labels[code];
    await until(() => options.run((code, preference, label, quests) => {
      const field = document.querySelector('#interface-language');
      return document.documentElement.lang === code && field?.value === preference && !field.disabled &&
        field.getBoundingClientRect().height > 0 && field.labels[0].textContent === label &&
        document.querySelector('#opt-tab-quests .opt-nav-label')?.textContent === quests;
    }, code, preference, label, quests), code + ' preferences');
    await until(() => panel.run((code, settings, ungrouped) =>
      document.documentElement.lang === code && document.querySelector('.sp-settings')?.ariaLabel === settings &&
      [...document.querySelectorAll('.ws-title')].some(el => el.textContent === ungrouped),
    code, settings, ungrouped), code + ' panel');
    assert.ok(await flagsMatch(options), code + ' settings flags');
    const chinese = code.startsWith('zh');
    assert.deepEqual(await options.run(() => {
      const chips = [...document.querySelectorAll('.ai-provider-chip')];
      return [
        ...chips.slice(0, 2).map(el => el.querySelector('strong').textContent),
        ...chips.map(el => [el.getAttribute('aria-checked'), !!el.querySelector('.ai-provider-badge')]),
        document.querySelector('#ai-base-url').placeholder,
        document.querySelector('#ai-model-name').placeholder,
        document.querySelector('#ai-organize .deepseek-key-link').href,
      ];
    }), [
      ...(chinese ? ['DeepSeek', 'OpenAI'] : ['OpenAI', 'DeepSeek']),
      ['true', true], ['false', false], ['false', false], ['false', false],
      chinese ? 'https://api.deepseek.com' : 'https://api.openai.com/v1',
      chinese ? 'deepseek-flash' : 'gpt-4o-mini',
      chinese ? 'https://platform.deepseek.com/api_keys' : 'https://platform.openai.com/api-keys',
    ], code + ' recommended AI service');
    assert.equal(await options.run(() => document.title), settings + ' · TwigDesk');
  };
  // macOS may use the system locale even with --lang=fr.
  const browserCode = await options.run(async supported => {
    for (const tag of [chrome.i18n.getUILanguage(), ...await chrome.i18n.getAcceptLanguages()]) {
      const locale = new Intl.Locale(tag);
      if (locale.language === 'zh') return locale.maximize().script === 'Hant' ? 'zh-TW' : 'zh-CN';
      const code = supported.find(code => code.split('-')[0] === locale.language);
      if (code) return code;
    }
    return 'en';
  }, Object.keys(labels));
  await verify(browserCode, 'auto');
  assert.deepEqual(await options.run(() => chrome.storage.local.get('twigdesk_language')), {});
  console.log('PASS browser language on first install with no preference', browserCode);
  await choose('en');
  await verify('en');
  assert.equal(await options.run(() => document.querySelector('.opt-demo-link').innerText.trim()), 'Open demo');
  await options.run(() => document.querySelector('.opt-demo-link').click());
  await until(async () => (await browser.targets()).some(t => t.url.endsWith('/demo.html')), 'open studio from settings');
  const studio = await browser.page('demo.html');
  const verifyStudio = async (code, title) => {
    await until(() => studio.run((code, title) =>
      document.documentElement.lang === code && document.querySelector('.promo-language')?.value === code &&
      document.querySelector('.doodle-note-title')?.textContent === title, code, title), code + ' studio');
    assert.ok(await flagsMatch(studio), code + ' demo flags');
  };
  await verifyStudio('en', 'Linked tabs form a tree');
  await studio.run(() => {
    const note = document.querySelector('.doodle-note-title');
    note.focus();
    note.textContent = 'My {0} note';
    note.blur();
    const field = document.querySelector('.promo-language');
    field.value = 'es';
    field.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await verify('es');
  await verifyStudio('es', 'Las pestañas forman árboles');
  await choose('en');
  await verifyStudio('en', 'My {0} note');
  console.log('PASS settings and studio sync in both directions, custom notes stay in their language');
  const saved = await panel.run(() => chrome.runtime.sendMessage({ type: 'CREATE_WORKSPACE', name: '设置{0}' }));
  assert.ok(saved.ok);
  for (const code of ['zh-CN', 'zh-TW', 'es', 'ja', 'de', 'pt-BR', 'ko', 'ru', 'en', 'fr']) {
    await choose(code);
    await verify(code);
    if (labels[code][5]) await verifyStudio(code, labels[code][5]);
    assert.ok(await panel.run(() => [...document.querySelectorAll('.ws-title')].some(el => el.textContent === '设置{0}')));
    assert.equal(await panel.run(() => document.documentElement.scrollWidth <= innerWidth), true);
    console.log('PASS live switch', code);
  }
  await verifyStudio('fr', 'Les liens forment un arbre');
  await studio.cdp('Page.bringToFront');
  for (let index = 0; index < 8; index++) {
    await studio.run(i => document.querySelectorAll('.promo-seg')[0].children[i].click(), index);
    await until(() => studio.run(i => {
      const canvas = document.querySelector('.promo-canvas');
      const arrows = [...canvas.querySelectorAll('[data-promo-target]')];
      return document.querySelector('.promo-seg .active')?.textContent.startsWith('0' + (i + 1)) &&
        arrows.length > 0 && arrows.every(a => canvas.querySelector(a.dataset.promoTarget)) &&
        !/[一-龥]/.test(canvas.innerText);
    }, index), 'French demo scene ' + (index + 1));
  }
  console.log('PASS all eight localized scenes and annotation targets');
  const created = await panel.run(() => chrome.runtime.sendMessage({ type: 'CREATE_WORKSPACE' }));
  assert.equal(created.workspace?.name, labels.fr[4]);
  await options.cdp('Page.bringToFront');
  await options.run(() => document.querySelector('#opt-tab-quests').click());
  await until(() => options.run(() => document.body.innerText.includes('Installez la barre latérale')), 'French onboarding');
  await choose('es');
  await verify('es');
  await choose('fr');
  await verify('fr');
  await choose('auto');
  await verify(browserCode, 'auto');
  assert.deepEqual(await options.run(() => chrome.storage.local.get('twigdesk_language')), { twigdesk_language: 'auto' });
  await until(() => studio.run(code => document.documentElement.lang === code &&
    document.querySelector('.promo-language')?.value === 'auto', browserCode), 'studio follows browser again');
  await choose('fr');
  await verify('fr');
  await browser.close();
  browser = await launch();
  const restored = await browser.page('options.html');
  await until(() => restored.run(() => document.querySelector('#interface-language')?.value === 'fr'), 'persisted language');
  const checkLanguage = (code, preference = 'auto') => until(() => restored.run((code, preference) =>
    document.documentElement.lang === code && document.querySelector('#interface-language')?.value === preference,
  code, preference), preference + ' → ' + code);
  // Simulate a change of UI language and ordered browser preferences in this page only.
  const changeBrowser = (ui, preferred) => restored.run((ui, preferred) => {
    chrome.i18n.getUILanguage = () => ui;
    chrome.i18n.getAcceptLanguages = async () => preferred;
    window.dispatchEvent(new Event('languagechange'));
  }, ui, preferred);
  await changeBrowser('ja-JP', ['de-DE']);
  await checkLanguage('fr', 'fr');
  await restored.run(() => chrome.storage.local.set({ twigdesk_language: 'auto' }));
  await checkLanguage('ja');
  await changeBrowser('it-IT', ['nl-NL', 'zh-HK', 'de-DE']);
  await checkLanguage('zh-TW');
  await changeBrowser('it-IT', ['nl-NL']);
  await checkLanguage('en');
  await changeBrowser('de-AT', ['fr']);
  await checkLanguage('de');
  await restored.run(() => chrome.storage.local.set({ twigdesk_language: 'es' }));
  await checkLanguage('es', 'es');
  await restored.run(() => chrome.storage.local.set({ twigdesk_language: 'unknown' }));
  await checkLanguage('de');
  console.log('PASS localized worker, restart, manual override, browser changes and fallback order');
  await restored.run(() => document.querySelectorAll('.ai-provider-chip')[1].click());
  await restored.run(() => chrome.storage.local.set({ twigdesk_language: 'fr' }));
  await checkLanguage('fr', 'fr');
  assert.equal(await restored.run(() => document.querySelector('.ai-provider-chip[aria-checked=true] strong').textContent), 'DeepSeek');
  assert.equal(await restored.run(() => document.querySelector('.ai-provider-badge').parentElement.querySelector('strong').textContent), 'OpenAI');
  await restored.run(() => chrome.storage.local.set({ twigdesk_language: 'zh-CN' }));
  await checkLanguage('zh-CN', 'zh-CN');
  await restored.run(() => document.querySelectorAll('.ai-provider-chip')[1].click());
  await until(() => restored.run(async () => {
    const { state } = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
    return state.settings.aiProvider === 'openai' && state.settings.aiProviderAuto === false;
  }), 'explicit OpenAI choice saved');
  await browser.close();
  browser = await launch();
  const reopened = await browser.page('options.html#ai-organize');
  await until(() => reopened.run(() => document.documentElement.lang === 'zh-CN' &&
    document.querySelector('.ai-provider-chip[aria-checked=true] strong')?.textContent === 'OpenAI' &&
    document.querySelector('.ai-provider-chip strong')?.textContent === 'DeepSeek' &&
    document.querySelector('#ai-organize .deepseek-key-link')?.hostname === 'platform.openai.com'), 'explicit provider after restart');
  console.log('PASS AI defaults for all interface languages and manual choice after restart');
} finally {
  await browser?.close();
  await rm(profile, { recursive: true, force: true });
}
