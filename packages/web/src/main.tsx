import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { previewEnabled } from './preview.ts';
import { trackAppErrors } from './usage-client.ts';
import './styles.css';

// 開発中のシナリオの印（?preview=1 / 0。D-232）を、画面が URL を書き換える前に読んで覚える
previewEnabled();
// 画面のエラーの記録（D-266）。最初の描画のエラーも拾えるよう、描く前に付ける
trackAppErrors();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
