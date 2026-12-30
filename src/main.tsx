import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import './index.css';

const rootEl = document.getElementById('root');

if (!rootEl) {
  throw new Error('未找到 #root 挂载节点，无法初始化零碳智慧园区 VPP 平台');
}

ReactDOM.createRoot(rootEl).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
