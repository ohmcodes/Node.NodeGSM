'use strict';
// NodeGSM Android shell: a list of saved connections (stored on this phone only). Opening one loads that NodeGSM in this WebView.
//   relay  -> https://<relay>/r/<agent id>/      direct -> https://<your address>/
(function () {
  var KEY = 'nodegsm.connections';
  var $ = function (id) { return document.getElementById(id); };
  var AGENT = /^[a-f0-9]{16,64}$/;

  function load() { try { var a = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function save(a) { try { localStorage.setItem(KEY, JSON.stringify(a)); } catch (e) { /* storage unavailable */ } }

  /** https only; returns the normalised origin + path without a trailing slash, or '' */
  function cleanUrl(v) {
    try { var u = new URL(String(v || '').trim()); if (u.protocol !== 'https:') return ''; return (u.origin + u.pathname).replace(/\/+$/, ''); } catch (e) { return ''; }
  }
  function targetOf(c) { return c.type === 'relay' ? c.url + '/r/' + c.id + '/' : c.url + '/'; }

  function paint() {
    var list = $('list'); list.textContent = '';
    var items = load();
    if (!items.length) { var p = document.createElement('li'); p.textContent = 'No connections yet. Add one below.'; p.className = 'muted'; list.appendChild(p); }
    items.forEach(function (c, i) {
      var li = document.createElement('li');
      var go = document.createElement('button'); go.className = 'go'; go.type = 'button';
      go.textContent = c.name; var s = document.createElement('small'); s.textContent = (c.type === 'relay' ? 'via relay: ' : 'direct: ') + c.url; go.appendChild(s);
      go.onclick = function () { location.href = targetOf(c); };
      var del = document.createElement('button'); del.className = 'del'; del.type = 'button'; del.textContent = 'Remove';
      del.onclick = function () { var a = load(); a.splice(i, 1); save(a); paint(); };
      li.appendChild(go); li.appendChild(del); list.appendChild(li);
    });
  }

  $('type').onchange = function () { var r = $('type').value === 'relay'; $('relayFields').hidden = !r; $('directFields').hidden = r; };
  $('add').onsubmit = function (e) {
    e.preventDefault(); $('err').textContent = '';
    var type = $('type').value; var name = $('name').value.trim() || 'NodeGSM';
    var c = { name: name.slice(0, 40), type: type };
    if (type === 'relay') {
      c.url = cleanUrl($('relayUrl').value); c.id = $('relayId').value.trim().toLowerCase();
      if (!c.url) { $('err').textContent = 'The relay address must start with https://'; return; }
      if (!AGENT.test(c.id)) { $('err').textContent = 'The agent id is 16-64 characters (0-9, a-f), shown in NodeGSM Settings > Relay.'; return; }
    } else {
      c.url = cleanUrl($('directUrl').value);
      if (!c.url) { $('err').textContent = 'The address must start with https://'; return; }
    }
    var a = load(); a.push(c); save(a); $('add').reset(); $('type').onchange(); paint();
  };
  paint();
})();
