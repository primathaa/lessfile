import React from 'react';
import ReactDOM from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import { AdminApp } from '@/AdminApp';
import { cleanupLegacyStorage, restoreSpaRedirect } from '@/lib/auth';
import '@/styles/base.css';

cleanupLegacyStorage();
restoreSpaRedirect();

const rootEl = document.getElementById('admin-root');
if (rootEl) {
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <MotionConfig reducedMotion="user">
        <AdminApp />
      </MotionConfig>
    </React.StrictMode>,
  );
}
