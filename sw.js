// 지수 관측소 Push-Only Service Worker (v11.23.0)
// 캐시를 건드리지 않고 오직 Web Push 수신 및 알림 클릭 이동만 담당합니다.

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', event => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (_) {
    data = { title: '지수 관측소 알림', body: event.data ? event.data.text() : '' };
  }
  const title = data.title || '지수 관측소 알림';
  const options = {
    body: data.body || '지수 관측소에서 상세 내용을 확인하세요.',
    icon: './icon-192.png',
    badge: './icon-192.png',
    tag: data.tag || 'daybook-alert',
    renotify: true,
    data: {
      url: data.url || './',
      code: data.code || ''
    }
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || './';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clientList => {
      for (const client of clientList) {
        if (client.url && client.url.includes('Index-daybook')) {
          if ('navigate' in client && targetUrl.includes('?stock=')) {
            client.navigate(targetUrl).catch(() => {});
          }
          return client.focus();
        }
      }
      return self.clients.openWindow(targetUrl);
    })
  );
});
