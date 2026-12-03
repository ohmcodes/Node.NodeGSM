'use strict';
// Minimal service worker so the browser offers "Install app" / "Add to Home screen". It never caches: NodeGSM is live data behind a login.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => { /* network only */ });
