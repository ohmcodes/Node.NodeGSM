'use strict';
// Account page of the web mode: password, two-factor authentication, other sessions. Talks to the web* API channels.
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var msg = $('acMsg');
  function say(t, bad) { msg.textContent = t; msg.style.color = bad ? 'var(--bad)' : 'var(--muted)'; }
  async function call(name) {
    var args = Array.prototype.slice.call(arguments, 1);
    var r = await window.ngsmRemote.fetch('api/' + encodeURIComponent(name), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ args: args }) });
    if (r.status === 401) { location.href = 'login.html'; throw new Error('Signed out'); }
    var j = await r.json();
    if (!j.ok) throw new Error(j.error || 'Request failed');
    return j.data;
  }
  async function act(fn, ok) { try { var v = await fn(); if (ok) say(ok); return v; } catch (e) { say(e.message, true); } }

  async function paint() {
    var a = await call('webAccount');
    $('acUser').textContent = a.username; $('acRole').textContent = a.role;
    $('acBanner').hidden = !a.limited; $('acBack').hidden = !!a.limited;
    $('tfOff').hidden = a.totp; $('tfOn').hidden = !a.totp;
    $('tfLeft').textContent = a.recoveryLeft + ' recovery code(s) left';
    paintKeys(a.passkeys || []);
  }

  // ---- passkeys (WebAuthn) ----
  var canPasskey = !!(window.PublicKeyCredential && navigator.credentials);
  function b2u(buf) { var s = ''; var b = new Uint8Array(buf); for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s).split('+').join('-').split('/').join('_').replace(/=+$/, ''); }
  function u2b(str) { var s = String(str).replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; var bin = atob(s); var b = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i); return b.buffer; }
  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function paintKeys(list) {
    $('pkAdd').disabled = !canPasskey;
    $('pkNote').textContent = canPasskey ? '' : 'This browser or address cannot use passkeys: open the page at localhost or over HTTPS.';
    $('pkList').innerHTML = list.length ? '<table style="width:100%"><tr><th align=left>Name</th><th align=left>Added</th><th align=left>Last used</th><th></th></tr>' + list.map(function (p) { return '<tr><td>' + esc(p.name) + '</td><td>' + new Date(p.createdAt).toLocaleDateString() + '</td><td>' + (p.lastUsed ? new Date(p.lastUsed).toLocaleString() : 'never') + '</td><td><button type="button" class="danger" data-pk="' + esc(p.id) + '">Remove</button></td></tr>'; }).join('') + '</table><div class="row" style="margin-top:6px"><input id="pkPw" type="password" placeholder="password (needed to remove)" autocomplete="current-password" style="width:230px"></div>' : '<p class="small muted">No passkey yet.</p>';
    $('pkList').querySelectorAll('[data-pk]').forEach(function (b) { b.onclick = function () { act(async function () { await call('webPasskeyRemove', b.getAttribute('data-pk'), $('pkPw').value); say('Passkey removed.'); await paint(); }); }; });
  }
  $('pkAdd').onclick = function () {
    act(async function () {
      var o = await call('webPasskeyBegin');
      o.challenge = u2b(o.challenge); o.user.id = u2b(o.user.id); o.excludeCredentials = (o.excludeCredentials || []).map(function (c) { return { type: c.type, id: u2b(c.id) }; });
      var cred = await navigator.credentials.create({ publicKey: o });
      var r = cred.response;
      var out = await call('webPasskeyFinish', { id: b2u(cred.rawId), clientDataJSON: b2u(r.clientDataJSON), attestationObject: b2u(r.attestationObject) }, $('pkName').value);
      $('pkName').value = '';
      if (out.recoveryCodes && out.recoveryCodes.length) { $('pkCodeList').textContent = out.recoveryCodes.join(String.fromCharCode(10)); $('pkCodes').hidden = false; }
      say('Passkey added.'); await paint();
    });
  };
  $('acOut').onclick = async function () { await window.ngsmRemote.fetch('logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); window.ngsmRemote.setToken(''); location.href = 'login.html'; };
  $('acOthers').onclick = function () { act(async function () { var n = await call('webSignOutOthers'); say(n + ' other session(s) signed out.'); }); };
  $('pwBtn').onclick = function () { act(async function () { await call('webPasswordChange', $('pwOld').value, $('pwNew').value); $('pwOld').value = ''; $('pwNew').value = ''; say('Password changed.'); }); };
  $('tfBegin').onclick = function () { act(async function () { var t = await call('webTotpBegin'); $('tfSecret').textContent = t.secret.replace(/(.{4})/g, '$1 ').trim(); $('tfUri').textContent = 'otpauth link'; $('tfUri').href = t.uri; $('tfSetup').hidden = false; }); };
  $('tfConfirm').onclick = function () { act(async function () { var codes = await call('webTotpConfirm', $('tfCode').value); $('tfList').textContent = codes.join('\n'); $('tfCodes').hidden = false; $('tfSetup').hidden = true; say('Two-factor authentication is on.'); await paint(); $('tfCodes').hidden = false; }); };
  $('tfDisable').onclick = function () { act(async function () { await call('webTotpDisable', $('tfPw').value); $('tfPw').value = ''; $('tfCodes').hidden = true; say('Two-factor authentication is off.'); await paint(); }); };
  paint().catch(function (e) { say(e.message, true); });
})();
