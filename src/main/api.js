'use strict';
// Transport-agnostic API table: { channelName: fn(...args) }.
// Electron mounts it on ipcMain (see main.js); the headless server (src/server/headless.js) mounts the same table on POST /api/<channel>.
// Functions return plain data or throw; the transport wraps the result as { ok, data } / { ok:false, error }.
const { detail: pluginDetail } = require('./plugins');
const path = require('path');
const appSettings = require('./settings');
const dataLocation = require('./dataLocation');
const platformMod = require('./platform');
const configEdit = require('./configEdit');
const { tokenFormatOk, registrationJson } = require('./services/discordCommands');
const discordPerms = require('./services/discordPermissions');

/**
 * @param {object} ctx
 *   mgr          ServerManager
 *   collector    MetricsCollector
 *   publicGames  () => array
 *   shell, dialog, app, nativeTheme   Electron modules (injected so this file stays testable)
 *   getWin       () => BrowserWindow | undefined
 *   currentBg    () => string
 *   beforeRelaunch  async () => void   (marks the app as quitting)
 *   eventLog, discord, discordBot, cluster, autoClear, consoles   service instances (services/*.js)
 */
/** Settings as the renderer sees them: the bot token never leaves the main process (botTokenSet tells whether one is saved). */
function publicSettings(s) {
  const { botToken, ...discord } = (s && s.discord) || {};
  const { secret, ...relay } = (s && s.relay) || {};   // the relay secret stays in the main process too (secretSet tells whether one is saved)
  return { ...s, discord: { ...discord, botTokenSet: !!botToken }, relay: { ...relay, secretSet: !!secret } };
}
/** Settings patch from the renderer: a blank / missing token keeps the saved one; clearBotToken:true removes it. */
function cleanSettingsPatch(p) {
  if (!p) return p;
  let out = p;
  if (p.discord && typeof p.discord === 'object') {
    const { clearBotToken, botTokenSet, ...d } = p.discord;
    if (clearBotToken === true) d.botToken = '';
    else if (typeof d.botToken !== 'string' || !d.botToken.trim()) delete d.botToken;
    out = { ...out, discord: d };
  }
  if (p.relay && typeof p.relay === 'object') {
    const { secretSet, clearSecret, ...r } = p.relay;
    if (clearSecret === true) r.secret = '';
    else if (typeof r.secret !== 'string' || !r.secret.trim()) delete r.secret;   // blank keeps the saved secret
    out = { ...out, relay: r };
  }
  return out;
}

function buildApi(ctx) {
  const { mgr, collector, shell, dialog, app, nativeTheme, getWin, currentBg } = ctx;
  const svc = (k) => { if (!ctx[k]) throw new Error(`Service not available: ${k}`); return ctx[k]; };
  const dlOpts = () => ({ appData: app && app.getPath ? app.getPath('appData') : undefined });
  const dlBusy = () => mgr.list().some((v) => v.status !== 'Stopped');
  const installedPlugins = () => Object.fromEntries((mgr.pluginInfo.loaded || []).map((p) => [p.id, p.version]));
  return {
    games: () => ctx.publicGames(),
    list: () => mgr.list(),
    get: (id) => mgr.getConfig(id),
    create: (game, name) => mgr.view(mgr.create(game, name).id),
    import: (game, name, dir) => mgr.view(mgr.importServer(game, name, dir).id),
    install: (id) => mgr.install(id),
    save: (id, patch) => { mgr.saveConfig(id, patch); return mgr.view(id); },
    start: (id) => mgr.start(id),
    stop: (id) => mgr.stop(id),
    restart: (id) => mgr.restart(id),
    remove: (id, files) => mgr.remove(id, files),
    console: (id) => mgr.getConsole(id),
    command: (id, text) => mgr.sendCommand(id, text),
    checkUpdate: (id) => mgr.checkUpdate(id),
    update: (id, validate) => mgr.update(id, validate),
    // backups (services/backup.js): backups() lists every server's backups, backups(id) one folder
    backups: (id) => (id === undefined || id === null || id === '' ? mgr.bk().listAll() : mgr.bk().list(id)),
    backup: (id, opts) => mgr.backup(id, opts),
    backupInfo: (id) => mgr.bk().info(id),
    backupPreview: (id, opts) => mgr.bk().preview(id, opts),
    restore: (id, f, opts) => mgr.restore(id, f, opts),
    restoreNew: async (folder, f, opts) => { const r = await mgr.bk().restoreAsNew({ folder, file: f }, opts); return { ...r, server: mgr.view(r.id) }; },
    deleteBackup: (id, f) => mgr.deleteBackup(id, f),
    backupDownload: (folder, f) => shell.showItemInFolder(mgr.bk().filePath(folder, f)),
    backupOpenFolder: (folder) => shell.openPath(mgr.bk().dirOf(folder)),
    firewall: (id, on) => mgr.firewall(id, on),
    listDir: (id, rel) => mgr.listDir(id, rel),
    readFile: (id, rel) => mgr.readTextFile(id, rel),
    writeFile: (id, rel, t) => mgr.writeTextFile(id, rel, t),
    openFolder: (id) => shell.openPath(mgr.filesDir(id)),
    configList: (id) => mgr.configList(id),
    configRead: (id, c) => mgr.readConfig(id, c),
    configWrite: (id, c, t) => mgr.writeConfig(id, c, t),
    configCreate: (id, c) => mgr.createConfig(id, c),
    // structured key/value editing (pure helpers, see configEdit.js): parse(format, text) and edit(format, text, ops)
    configParse: (format, text) => configEdit.parse(format, text),
    configEdit: (format, text, ops) => configEdit.edit(format, text, ops),
    // files auto-clear (services/autoClear.js)
    autoClearList: (id) => svc('autoClear').list(id),
    autoClearSave: (id, rules) => svc('autoClear').save(id, rules),
    autoClearRun: (id, ruleIndex, dryRun) => svc('autoClear').run(id, ruleIndex, dryRun),
    // consoles (services/consoles.js): the game console plus the plugin's injected consoles (log tail, RCON)
    consolesList: (id) => svc('consoles').list(id),
    consoleCommand: (id, consoleId, text) => svc('consoles').command(id, consoleId, text),
    consoleStart: (id, consoleId) => svc('consoles').startLog(id, consoleId),
    consoleStop: (id, consoleId) => svc('consoles').stopLog(id, consoleId),
    logsList: (id) => mgr.logsList(id),
    logStart: (id, l) => mgr.logStart(id, l),
    logStop: (id, l) => mgr.logStop(id, l),
    pluginDetail: (id) => pluginDetail(id),
    openExternal: (u) => { if (!/^https?:\/\//i.test(String(u))) throw new Error('Only http(s) links can be opened'); return shell.openExternal(String(u)); },
    bulk: (action, ids) => mgr.bulk(action, ids),
    kill: (id) => mgr.kill(id),
    eventLogQuery: (f) => svc('eventLog').query(f),
    eventLogExport: (f) => svc('eventLog').export(f),
    eventLogClear: () => svc('eventLog').clear(),
    // clusters (services/cluster.js)
    clusters: () => svc('cluster').list(),
    clusterCreate: (o) => svc('cluster').create(o),
    clusterSave: (id, patch) => svc('cluster').save(id, patch),
    clusterDelete: (id) => svc('cluster').delete(id),
    clusterUpdatePlan: (id, o) => svc('cluster').updatePlan(id, o),
    clusterUpdate: (id, o) => svc('cluster').update(id, o),
    clusterConfigPlan: (id, o) => svc('cluster').configPlan(id, o),
    clusterConfigApply: (id, o) => svc('cluster').configApply(id, o),
    clusterClearPlan: (id, o) => svc('cluster').clearPlan(id, o),
    clusterClear: (id, o) => svc('cluster').clear(id, o),
    discordInfo: () => svc('discord').info(),
    discordTest: (kind, template) => svc('discord').test(kind, template),
    discordPreview: (template, sampleVars, event) => svc('discord').preview(template, sampleVars, event),
    platformInfo: () => (ctx.platformInfo ? ctx.platformInfo() : require('./core').platformInfo('desktop')),
    settingsDefaults: () => appSettings.DEFAULTS,
    metricsState: () => collector.state(),
    pluginsInfo: () => mgr.pluginInfo,
    pluginsReload: () => mgr.reloadPlugins(),
    pluginsInstallZip: async () => {
      const r = await dialog.showOpenDialog(getWin(), { filters: [{ name: 'Plugin zip', extensions: ['zip'] }], properties: ['openFile'] });
      return r.canceled ? null : mgr.installPlugin(r.filePaths[0]);
    },
    pluginsInstallFolder: async () => {
      const r = await dialog.showOpenDialog(getWin(), { properties: ['openDirectory'] });
      return r.canceled ? null : mgr.installPlugin(r.filePaths[0]);
    },
    pluginsFolder: () => shell.openPath(mgr.pluginsDir),
    // catalogue (catalogue.js): the list is cached on disk; refresh() only touches the network when it is stale or forced
    catalogueState: () => svc('catalogue').state(installedPlugins()),
    catalogueRefresh: async (force) => { await svc('catalogue').refresh({ force: force === true }); return svc('catalogue').state(installedPlugins()); },
    catalogueDetail: (id) => svc('catalogue').detail(id),
    catalogueInstall: async (id) => { const got = await svc('catalogue').install(id); return { id: got, state: svc('catalogue').state(installedPlugins()) }; },
    metrics: () => mgr.metrics(),
    // Steam account for games that need one (SteamCMD caches the login; only the account name is saved, never the password)
    steamStatus: () => ({ username: (mgr.settings.steam || {}).username || '' }),
    steamLogin: async (user, pass, code) => {
      const r = await mgr.steam.login({ user, pass, code }, (l) => mgr.emit('steamLog', l));
      if (r.ok) mgr.saveSettings({ steam: { username: String(user).trim() } });
      return { ok: r.ok, needGuard: !!r.needGuard, error: r.error || '', username: r.ok ? String(user).trim() : (mgr.settings.steam || {}).username || '' };
    },
    steamLogout: async () => { await mgr.steam.logout(); mgr.saveSettings({ steam: { username: '' } }); return { username: '' }; },
    discordStatusInfo: () => svc('discordStatus').info(),
    discordStatusRefresh: () => svc('discordStatus').refresh(),   // live status board: post / edit every board now
    discordBotStatus: () => svc('discordBot').status(),
    discordBotRestart: async () => svc('discordBot').restart(),
    // validates the token format only (no network); without an argument it checks the saved token
    discordBotTest: (candidate) => {
      const t = typeof candidate === 'string' && candidate.trim() ? candidate.trim() : mgr.settings.discord.botToken;
      return tokenFormatOk(t) ? { ok: true } : { ok: false, error: t ? 'This does not look like a bot token (three parts separated by dots).' : 'No bot token is saved.' };
    },
    discordBotCommands: () => registrationJson(),
    // permission editor: parses the text (pure, nothing is saved) and reports per-line errors, unknown-server warnings and the server names for the preview
    discordPermParse: (text) => {
      const servers = mgr.list().map((v) => ({ id: String(v.id), name: v.name }));
      const r = discordPerms.parseRules(text, { knownServerIds: servers.map((x) => x.id) });
      return { ...r, servers, actions: discordPerms.ACTIONS };
    },
    discordPermFormat: (rules) => discordPerms.formatRules(rules),
    settings: () => publicSettings(mgr.settings),
    saveSettings: (p) => {
      const s = mgr.saveSettings(cleanSettingsPatch(p));
      if (ctx.discordBot) ctx.discordBot.apply().catch(() => {});
      if (ctx.discordStatus) ctx.discordStatus.sync().catch(() => {});   // board on / off / webhook / interval changed   // reconnects only when the bot fields changed
      if (app && app.setLoginItemSettings) app.setLoginItemSettings({ openAtLogin: !!s.startOnLogin, args: (s.web && s.web.enabled) || (s.relay && s.relay.enabled) ? ['--hidden'] : [] });   // with Web access on, a login start stays in the tray
      if (nativeTheme) nativeTheme.themeSource = s.theme;
      const win = getWin && getWin();
      if (win && !win.isDestroyed()) win.setBackgroundColor(currentBg());
      return publicSettings(s);
    },
    relaunch: async () => {
      ctx.beforeRelaunch();   // web mode: throws a restart hint, the process is never restarted from the browser
      try { await mgr.shutdown(); } catch { /* ignore */ }
      app.relaunch();
      app.exit(0);
    },
    // data folder (dataLocation.js): where servers, backups, settings and downloads live. Desktop only - a web/headless server is configured with --data / NODEGSM_DATA.
    dataLocation: () => {
      const opts = dlOpts();
      const standard = platformMod.standardDataDir(opts);
      const old = path.basename(mgr.dir).toLowerCase() === 'wgsm' && path.basename(path.dirname(mgr.dir)).toLowerCase() === 'node-wgsm2026';
      return {
        current: mgr.dir, standard, pointer: dataLocation.readPointer(opts),
        envOverride: !!(process.env.NODEGSM_DATA || process.env.WGSM_DATA),
        oldFolder: old,   // the folder used by pre-NodeGSM builds; "Use the standard folder" moves it to `standard`
      };
    },
    dataLocationPlan: async (to, mode) => dataLocation.plan({ from: mgr.dir, to, mode, busy: dlBusy() }),
    dataLocationMove: async (to, mode) => {
      if (!ctx.emit || (ctx.platformInfo && ctx.platformInfo().mode === 'web')) throw new Error('Changing the data folder is only available in the desktop app.');
      if (process.env.NODEGSM_DATA || process.env.WGSM_DATA) throw new Error('The data folder is set by the NODEGSM_DATA environment variable; remove it first.');
      const r = await dataLocation.relocate({ from: mgr.dir, to, mode, busy: dlBusy(), pointerOpts: dlOpts(), onProgress: (p) => ctx.emit('dataLocation:progress', p) });
      ctx.emit('dataLocation:progress', { ...r, done: true, moved: true });
      return r;   // the renderer then asks for relaunch; the old folder is left in place
    },
    dataLocationOpenOld: (dir) => shell.openPath(String(dir || mgr.dir)),
    pickFolder: async () => {
      const r = await dialog.showOpenDialog(getWin(), { properties: ['openDirectory'] });
      return r.canceled ? null : r.filePaths[0];
    },
  };
}

module.exports = { buildApi };
