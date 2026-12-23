import { startLanguage, tr } from '../shared/i18n';
import React from 'react';
import ReactDOM from 'react-dom/client';
import '../styles/tokens.css';
import { App } from './App';

const root = ReactDOM.createRoot(document.getElementById('root')!);
const standalone = location.protocol !== 'chrome-extension:';
void startLanguage(() => {
  document.title = tr('TwigDesk · 演示示例与宣传出图工坊');
  root.render(<React.StrictMode><App /></React.StrictMode>);
}, standalone ? async code => {
  const response = await fetch('./locales/' + code + '.json');
  if (!response.ok) throw new Error('Missing demo catalog');
  return response.json();
} : undefined);
