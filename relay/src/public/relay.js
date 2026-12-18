'use strict';
// Relay front page: open /r/<agent id>/ (ids are remembered in this browser only).
(function () {
  var KEY = 'nodegsm.relay.saved'; var ID = /^[a-f0-9]{16,64}$/;
  var $ = function (i) { return document.getElementById(i); };
  function load() { try { var a = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(a) ? a.filter(function (x) { return x && ID.test(x.id); }) : []; } catch (e) { return []; } }
  function save(a) { try { localStorage.setItem(KEY, JSON.stringify(a)); } catch (e) { /* storage unavailable */ } }
  function paint() {
    var ul = $('list'); ul.textContent = '';
    load().forEach(function (c, i) {
      var li = document.createElement('li'); var a = document.createElement('a'); a.href = 'r/' + c.id + '/'; a.textContent = c.name || 'NodeGSM';
      var s = document.createElement('small'); s.textContent = c.id; a.appendChild(s);
      var d = document.createElement('button'); d.type = 'button'; d.className = 'del'; d.textContent = 'Remove';
      d.onclick = function () { var l = load(); l.splice(i, 1); save(l); paint(); };
      li.appendChild(a); li.appendChild(d); ul.appendChild(li);
    });
  }
  $('open').onsubmit = function (e) {
    e.preventDefault(); $('err').textContent = '';
    var id = $('id').value.trim().toLowerCase();
    if (!ID.test(id)) { $('err').textContent = 'The agent id is 16-64 characters (0-9, a-f).'; return; }
    if ($('remember').checked) { var l = load().filter(function (x) { return x.id !== id; }); l.push({ id: id, name: $('name').value.trim().slice(0, 40) }); save(l); }
    location.href = 'r/' + id + '/';
  };
  paint();
})();
