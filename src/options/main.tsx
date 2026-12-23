import { startLanguage } from '../shared/i18n';
import { watchErrors } from '../shared/diagnostics';
import React from 'react';
import ReactDOM from 'react-dom/client';
import '../styles/tokens.css';
import { App } from './App';

watchErrors('设置页');
const root = ReactDOM.createRoot(document.getElementById('root')!);
void startLanguage(() => root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
));
