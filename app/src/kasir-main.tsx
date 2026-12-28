import React from 'react';
import ReactDOM from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import { KasirApp } from '@/KasirApp';
import { cleanupLegacyStorage, restoreSpaRedirect } from '@/lib/auth';
import '@/styles/base.css';

cleanupLegacyStorage();
restoreSpaRedirect();

const rootEl = document.getElementById('kasir-root');
if (rootEl) {
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <MotionConfig reducedMotion="user">
        <KasirApp />
      </MotionConfig>
    </React.StrictMode>,
  );
}
