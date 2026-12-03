'use strict';
// Applies the saved appearance and panel layout synchronously so the window never flashes the wrong theme/layout.
(function () {
  var r = document.documentElement;
  try {
    var s = JSON.parse(localStorage.getItem('nodegsm.appearance') || '{}');
    var theme = s.theme === 'light' ? 'light' : s.theme === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : 'dark';
    r.dataset.theme = theme;
    r.dataset.anim = s.animations === false ? 'off' : 'on';
    if (/^#[0-9a-f]{6}$/i.test(s.accent || '')) r.style.setProperty('--accent', s.accent);
  } catch (e) { /* defaults */ }
  try {
    var u = JSON.parse(localStorage.getItem('nodegsm.ui') || '{}');
    r.dataset.leftCollapsed = u.leftCollapsed ? '1' : '0';
    r.dataset.rightCollapsed = u.rightCollapsed ? '1' : '0';
    r.dataset.bottomCollapsed = u.bottomCollapsed ? '1' : '0';
    r.dataset.navCollapsed = u.navCollapsed ? '1' : '0';
  } catch (e) { /* defaults: nothing collapsed */ }
})();

// Inside the NodeGSM Android app (user agent contains "NodeGSMApp"): a small button returns to the connection list (the app's own screen).
(function () {
  if (!/NodeGSMApp/.test(navigator.userAgent || '')) return;
  document.addEventListener('DOMContentLoaded', function () {
    var a = document.createElement('a');
    a.href = 'https://localhost/'; a.textContent = 'Connections';
    a.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:99999;font:12px system-ui,sans-serif;padding:6px 10px;border-radius:14px;background:rgba(20,22,28,.85);color:#e6e8ee;text-decoration:none;border:1px solid #2e3340';
    document.body.appendChild(a);
  });
})();
