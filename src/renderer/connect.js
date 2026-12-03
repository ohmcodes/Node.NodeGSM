'use strict';
// Connect page of the hosted web build: pick a relay (address + agent id) or a directly reachable NodeGSM server, check that it
// answers and allows this site, then continue to the normal sign-in. Only used when remote.js is STATIC; harmless otherwise.
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var R = window.ngsmRemote; var msg = $('cnMsg');
  var kind = function () { return document.querySelector('input[name=cnKind]:checked').value; };

  function sync() { $('cnRelay').hidden = kind() !== 'relay'; $('cnDirect').hidden = kind() !== 'direct'; }
  Array.prototype.forEach.call(document.querySelectorAll('input[name=cnKind]'), function (r) { r.addEventListener('change', sync); });

  var cur = R && R.saved();
  if (cur) { $('cnSaved').hidden = false; $('cnCur').textContent = cur; }
  $('cnForget').addEventListener('click', function (e) { e.preventDefault(); R.save(''); location.reload(); });

  $('cnForm').addEventListener('submit', async function (e) {
    e.preventDefault(); msg.textContent = '';
    var addr;
    if (kind() === 'relay') {
      var b = R.clean($('cnRelayUrl').value); var id = $('cnId').value.trim().toLowerCase();
      if (!b) { msg.textContent = 'Enter the relay address (https://...).'; return; }
      if (!/^[a-f0-9]{16,64}$/.test(id)) { msg.textContent = 'The agent id is 16-64 letters a-f and digits.'; return; }
      addr = b + 'r/' + id + '/';
    } else {
      addr = R.clean($('cnDirectUrl').value);
      if (!addr) { msg.textContent = 'Enter the server address (https://host:port).'; return; }
    }
    $('cnBtn').disabled = true;
    try {
      var r = await fetch(addr + 'auth/status', { credentials: 'omit' });
      var j = await r.json();
      if (!r.ok || typeof j.setup === 'undefined') throw new Error('not NodeGSM');
    } catch (x) {
      msg.textContent = 'Could not reach a NodeGSM there. Check the address, that the server is online, and that this site is listed under Allowed web pages.';
      $('cnBtn').disabled = false; return;
    }
    R.save(addr); location.href = 'login.html';
  });
  sync();
})();
