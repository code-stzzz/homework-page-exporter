(function () {
  "use strict";
  const KEY = "homeworkSourceRecoveryV1";
  const timers = new Map();
  let operations = Promise.resolve();
  const serialize = work => { const result = operations.then(work); operations = result.catch(() => {}); return result; };
  const readSessions = async () => (await chrome.storage.session.get(KEY))[KEY] || [];
  async function put(record) {
    const records = (await readSessions()).filter(value => value.token !== record.token && Date.now() - value.createdAt < 86400000);
    await chrome.storage.session.set({[KEY]: [...records.slice(-19), record]});
  }
  async function state(record) {
    const tab = await chrome.tabs.get(record.tabId);
    if (tab.url !== record.url) throw new Error("原作业页面已切换，请回到当前学生页面重新开始读取");
    const results = await chrome.scripting.executeScript({target: {tabId: record.tabId}, world: "MAIN", func: () => globalThis.HomeworkAutoSources?.status(document) || null});
    const value = results[0]?.result;
    if (!value || value.id !== record.jobId) throw new Error("原读取任务已结束或页面已刷新，请重新采集");
    return value;
  }
  async function show(record, value, force = false) {
    if (!value.pendingManual || (!force && record.lastShownItemId === value.pendingManual.itemId)) return;
    record.lastShownItemId = value.pendingManual.itemId;
    try {
      if (record.windowId !== undefined) { await chrome.windows.update(record.windowId, {focused: true}); await put(record); return; }
    } catch { record.windowId = undefined; }
    const window = await chrome.windows.create({url: chrome.runtime.getURL("source-recovery.html") + "#" + record.token, type: "popup", width: 520, height: 820});
    record.windowId = window.id; await put(record);
  }
  function schedule(record) {
    clearTimeout(timers.get(record.token));
    timers.set(record.token, setTimeout(() => {
      timers.delete(record.token);
      serialize(async () => {
        const latest = (await readSessions()).find(value => value.token === record.token);
        if (!latest) return;
        const value = await state(latest);
        if (value.pendingManual) await show(latest, value);
        else if (value.running) schedule(latest);
      }).catch(() => { /* Reopening the plugin can register the current page again. */ });
    }, 750));
  }
  async function handle(message, sender) {
    const base = chrome.runtime.getURL("");
    const page = sender.url?.split("#")[0];
    if (sender.id !== chrome.runtime.id || ![base + "popup.html", base + "source-recovery.html"].includes(page)) throw new Error("仅插件自身窗口可补充源码");
    if (["watch", "open"].includes(message.action)) {
      if (page !== base + "popup.html" || !Number.isInteger(message.tabId) || typeof message.jobId !== "string") throw new Error("读取任务参数无效");
      const tab = await chrome.tabs.get(message.tabId);
      if (!/^https?:\/\//i.test(tab.url || "")) throw new Error("请在学生作业网页开始读取");
      // Re-injection also lets a paused v0.4.1 page use the new continuation API.
      await chrome.scripting.executeScript({target: {tabId: tab.id}, world: "MAIN", files: ["auto-source.js"]});
      let record = (await readSessions()).find(value => value.tabId === tab.id && value.jobId === message.jobId && value.url === tab.url);
      record ||= {token: crypto.randomUUID(), tabId: tab.id, url: tab.url, jobId: message.jobId, createdAt: Date.now()};
      const value = await state(record); await put(record);
      if (value.pendingManual) await show(record, value, message.action === "open");
      else if (value.running) schedule(record);
      return {ok: true};
    }
    const record = (await readSessions()).find(value => value.token === message.token);
    if (!record || sender.url !== base + "source-recovery.html#" + record.token) throw new Error("补充窗口已失效，请从失败题目重新打开");
    if (message.action === "get") return {ok: true, state: await state(record)};
    if (message.action === "focus") {
      await state(record);
      const tab = await chrome.tabs.update(record.tabId, {active: true});
      await chrome.windows.update(tab.windowId, {focused: true});
      return {ok: true};
    }
    if (message.action !== "resume") throw new Error("未知的源码补充操作");
    await state(record);
    const results = await chrome.scripting.executeScript({target: {tabId: record.tabId}, world: "MAIN", args: [{jobId: record.jobId, itemId: message.itemId, action: message.skip === true ? "skip" : "paste", text: message.text, complete: message.complete === true}], func: request => globalThis.HomeworkAutoSources.resume(document, request)});
    if (!results[0]?.result) throw new Error("网页未返回补充结果，请核对原作业页面");
    const value = results[0].result;
    if (value.running) schedule(record);
    else if (value.pendingManual) await show(record, value);
    return {ok: true, state: value};
  }
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.type !== "homework-source-recovery") return false;
    serialize(() => handle(message, sender)).then(reply, error => reply({ok: false, error: error.message || String(error)}));
    return true;
  });
})();
