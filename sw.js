self.addEventListener('push', event => {
  event.waitUntil((async () => {
    let msg = { title: 'お得情報', body: '見守り中の商品を確認してください', url: './search.html' };
    try {
      const id = await new Promise(res => {
        const req = indexedDB.open('watch', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('kv');
        req.onsuccess = () => { const g = req.result.transaction('kv').objectStore('kv').get('id'); g.onsuccess = () => res(g.result); g.onerror = () => res(null); };
        req.onerror = () => res(null);
      });
      if (id) { const r = await fetch('https://ec-price-search.blacksugar0331.workers.dev/push-message?id=' + id); if (r.ok) msg = await r.json(); }
    } catch (e) {}
    await self.registration.showNotification(msg.title, { body: msg.body, icon: 'icon.svg', tag: 'kaidoki-watch', renotify: true, data: { url: msg.url } });
  })());
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil(clients.openWindow(event.notification.data?.url || './search.html'));
});
