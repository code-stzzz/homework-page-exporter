"use strict";
importScripts("archive.js");
importScripts("source-recovery-service.js");
importScripts("sidebar-service.js");
importScripts("batch-list.js", "batch-service.js");
const ARCHIVE_ALARM = "homework-archive-cleanup";
let queue = Promise.resolve();
function serialize(work) { const result = queue.then(work); queue = result.catch(() => {}); return result; }
async function readState(now) { const data = await chrome.storage.local.get(HomeworkArchive.KEY); return HomeworkArchive.load(data[HomeworkArchive.KEY], now); }
async function writeState(state) {
  if (new TextEncoder().encode(JSON.stringify(state)).length > 8 * 1024 * 1024) throw new Error("采集档案已接近容量上限（8 MB）。请先导出备份并删除不再需要的记录，再保存；原记录未被修改。");
  await chrome.storage.local.set({[HomeworkArchive.KEY]: state});
}
async function schedule(state, now) {
  if (!state.autoCleanup) { await chrome.alarms.clear(ARCHIVE_ALARM); return; }
  const alarm = await chrome.alarms.get(ARCHIVE_ALARM);
  const when = Math.max(now + 60000, state.lastCleanupAt + HomeworkArchive.PERIOD);
  if (!alarm || Math.abs(alarm.scheduledTime - when) > 60000) await chrome.alarms.create(ARCHIVE_ALARM, {when});
}
async function initialize() {
  const now = Date.now();
  // Local-only storage; website content scripts do not need direct archive access.
  if (chrome.storage.local.setAccessLevel) await chrome.storage.local.setAccessLevel({accessLevel: "TRUSTED_CONTEXTS"});
  const state = HomeworkArchive.cleanup(await readState(now), now).state;
  await writeState(state); await schedule(state, now);
  return state;
}
async function handle(message) {
  const now = Date.now();
  let state = await initialize();
  const action = message.action;
  let extra = {};
  if (action === "save") {
    const result = HomeworkArchive.add(state, message.report, message.classification || {}, now, crypto.randomUUID());
    state = result.state; extra = {duplicate: result.duplicate};
  } else if (action === "import") {
    if (!Array.isArray(message.files) || !message.files.length) throw new Error("请选择要导入的文件。");
    let added = 0, duplicates = 0;
    for (const file of message.files) {
      for (const item of HomeworkArchive.parseImport(file.content, file.name, message.overrides || {}, now)) {
        const result = HomeworkArchive.add(state, item.report, item, now, crypto.randomUUID());
        state = result.state; if (result.duplicate) duplicates++; else added++;
      }
    }
    extra = {added, duplicates};
  } else if (action === "delete") {
    if (!Array.isArray(message.ids) || !message.ids.length) throw new Error("请先选择记录。");
    const selected = new Set(message.ids);
    state = {...state, records: state.records.filter(record => !selected.has(record.id))};
  } else if (action === "cleanup") {
    const result = HomeworkArchive.cleanup(state, now, true); state = result.state; extra = {removed: result.removed};
  } else if (action === "settings") {
    if (typeof message.enabled !== "boolean") throw new Error("清理设置无效。");
    state = {...state, autoCleanup: message.enabled, lastCleanupAt: message.enabled && !state.autoCleanup ? now : state.lastCleanupAt};
  } else if (action !== "list") throw new Error("未知的采集档案操作。");
  await writeState(state); await schedule(state, now);
  return {ok: true, state, ...extra};
}
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type !== "homework-archive") return false;
  const base = chrome.runtime.getURL("");
  if (sender.id !== chrome.runtime.id || !["popup.html", "library.html"].some(page => sender.url?.split("#")[0] === base + page)) { reply({ok: false, error: "仅插件自身页面可访问采集档案。"}); return false; }
  serialize(() => handle(message)).then(reply, error => reply({ok: false, error: error.message || String(error)}));
  return true;
});
const wake = () => { serialize(initialize).catch(error => console.error("采集档案初始化失败", error)); };
chrome.runtime.onInstalled.addListener(wake);
chrome.runtime.onStartup.addListener(wake);
chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === ARCHIVE_ALARM) wake(); });
wake();
