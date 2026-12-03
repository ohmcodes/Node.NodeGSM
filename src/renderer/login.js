'use strict';
// Sign-in page of the web mode: first-time setup (access token + new owner account), then username + password, then the second step
// when the account has one: a passkey (WebAuthn) and / or the code from an authenticator app (or a recovery code).
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var form = $('loginForm'); var msg = $('loginMsg'); var btn = $('loginBtn');
  var mode = 'login'; var challenge = ''; var methods = { totp: true, passkey: false, recovery: true };
  var canPasskey = !!(window.PublicKeyCredential && navigator.credentials);

  function b2u(buf) { var s = ''; var b = new Uint8Array(buf); for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function u2b(str) { var s = String(str).replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; var bin = atob(s); var b = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i); return b.buffer; }

  function show(m) {
    mode = m;
    var showCode = m === 'code' && (methods.totp || methods.recovery || !methods.passkey || !canPasskey);
    $('fToken').hidden = m !== 'setup'; $('fUser').hidden = m === 'code'; $('fCode').hidden = !showCode;
    $('fPasskey').hidden = !(m === 'code' && methods.passkey && canPasskey);
    $('loginHint').textContent = m === 'setup' ? 'First start: create the owner account. The access token proves you control this computer; it is only needed once.'
      : m === 'code' ? (methods.passkey && canPasskey ? 'Second step: use your passkey' + (showCode ? ', or enter a code.' : '.') : 'Two-factor authentication: enter the code from your authenticator app (or a recovery code).') : 'Sign in with your account.';
    if (m === 'code' && methods.passkey && !canPasskey) $('loginHint').textContent += ' (This browser or address cannot use passkeys: open the page at localhost or over HTTPS.)';
    $('lblPass').textContent = m === 'setup' ? 'Choose a password (10+ characters)' : 'Password';
    $('loginPass').autocomplete = m === 'setup' ? 'new-password' : 'current-password';
    btn.textContent = m === 'setup' ? 'Create account' : m === 'code' ? 'Verify' : 'Sign in';
    btn.hidden = m === 'code' && !showCode;
    var f = m === 'setup' ? $('loginToken') : m === 'code' ? (showCode ? $('loginCode') : $('loginPasskey')) : $('loginUser'); f.focus();
  }

  async function post(url, body) {
    var r = await window.ngsmRemote.fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    var j = {}; try { j = await r.json(); } catch (x) { /* not json */ }
    return { r: r, j: j };
  }

  function done(res) {
    if (res.r.ok && res.j.ok) { if (res.j.token) window.ngsmRemote.setToken(res.j.token); location.href = res.j.limited ? 'account.html' : './'; return true; }
    msg.textContent = res.j.error || ('Sign-in failed (HTTP ' + res.r.status + ')');
    if (mode === 'code' && /expired/i.test(msg.textContent)) show('login');
    return false;
  }

  async function passkeyLogin() {
    msg.textContent = ''; $('loginPasskey').disabled = true;
    try {
      var o = await post('login', { challenge: challenge, passkeyOptions: true });
      if (!o.j.ok) { msg.textContent = o.j.error || 'Passkeys are not available here.'; return; }
      var opt = o.j.options; opt.challenge = u2b(opt.challenge);
      opt.allowCredentials = (opt.allowCredentials || []).map(function (c) { return { type: c.type, id: u2b(c.id) }; });
      var cred = await navigator.credentials.get({ publicKey: opt });
      var a = cred.response;
      done(await post('login', { challenge: challenge, passkey: { id: b2u(cred.rawId), clientDataJSON: b2u(a.clientDataJSON), authenticatorData: b2u(a.authenticatorData), signature: b2u(a.signature) } }));
    } catch (x) {
      msg.textContent = x && x.name === 'NotAllowedError' ? 'The passkey was cancelled or timed out. Try again.' : 'The passkey could not be used: ' + (x && x.message ? x.message : 'unknown error');
    } finally { $('loginPasskey').disabled = false; }
  }
  $('loginPasskey').addEventListener('click', passkeyLogin);

  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    msg.textContent = ''; btn.disabled = true;
    try {
      var res;
      if (mode === 'setup') res = await post('setup', { token: $('loginToken').value, username: $('loginUser').value, password: $('loginPass').value });
      else if (mode === 'code') res = await post('login', { challenge: challenge, code: $('loginCode').value });
      else res = await post('login', { username: $('loginUser').value, password: $('loginPass').value });
      if (res.j.need2fa) {
        challenge = res.j.challenge; methods = res.j.methods || { totp: true, passkey: false, recovery: true }; $('loginCode').value = ''; show('code'); btn.disabled = false;
        if (methods.passkey && canPasskey && !(methods.totp || methods.recovery)) passkeyLogin();   // only a passkey: ask for it right away
        return;
      }
      if (done(res)) return;
    } catch (x) { msg.textContent = 'Cannot reach the server'; }
    btn.disabled = false;
    if (mode === 'code') { $('loginCode').select(); } else { $('loginPass').value = ''; }
  });

  window.ngsmRemote.fetch('auth/status').then(function (r) { return r.json(); }).then(function (j) { show(j && j.setup ? 'setup' : 'login'); }).catch(function () { show('login'); });
})();
