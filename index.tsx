import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

// Service Worker 관리 (production only)
if ('serviceWorker' in navigator) {
  if (!import.meta.env.PROD) {
    // 개발 환경: 기존 Service Worker가 남아 있으면 제거한다.
    (async () => {
      try {
        const registrations = await navigator.serviceWorker.getRegistrations();
        if (registrations.length > 0) {
          await Promise.all(registrations.map((registration) => registration.unregister()));
          if ('caches' in window) {
            const cacheNames = await caches.keys();
            await Promise.all(cacheNames.map((name) => caches.delete(name)));
          }
        }
      } catch (error) {
        console.error('Error managing Service Workers:', error);
      }
    })();
  } else {
    // 새 배포로 서비스 워커가 교체되면 페이지를 한 번 새로고침한다.
    // 처음 방문(제어자가 없던 상태)에서는 새로고침하지 않는다.
    const hadController = Boolean(navigator.serviceWorker.controller);
    let refreshing = false;

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || refreshing) return;
      refreshing = true;
      window.location.reload();
    });

    // 같은 화면 복귀에서 visibilitychange와 pageshow가 겹쳐도 요청은 한 번만 보낸다.
    const UPDATE_THROTTLE_MS = 30 * 1000;
    let lastUpdateAt = 0;

    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('/sw.js', { updateViaCache: 'none' })
        .then((registration) => {
          console.log('ServiceWorker registration successful with scope: ', registration.scope);

          const checkForUpdate = () => {
            const now = Date.now();
            if (now - lastUpdateAt < UPDATE_THROTTLE_MS) return;
            lastUpdateAt = now;
            registration.update().catch(() => {
              /* 오프라인 등에서는 조용히 넘어간다 */
            });
          };

          // 등록 직후 한 번 확인해 새 배포를 바로 받아온다.
          checkForUpdate();

          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') checkForUpdate();
          });
          window.addEventListener('pageshow', checkForUpdate);
        })
        .catch((err) => {
          console.log('ServiceWorker registration failed: ', err);
        });
    });
  }
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
