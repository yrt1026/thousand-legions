import React from 'react';
import ReactDOM from 'react-dom/client';
import './ui/theme/guofeng.css';
import { App } from './m1/App';
import { loadAssetManifest } from './ui/assets/AssetRegistry';
import { soundEngine } from './ui/audio/soundEngine';

void loadAssetManifest().then(() => {
  soundEngine.refreshBgm();
});

const rootEl = document.getElementById('root');
if (rootEl) {
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}
