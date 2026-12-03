(function () {
  "use strict";
  const PREFIX = "homeworkSidebar:";
  const HOST = "https://new-teacher-vip.xiaomawang.com";
  const running = new Map();
  const actions = new Set();
  const writes = new Map();
  const get = async key => (await chrome.storage.session.get(key))[key];
  const set = (key, value) => chrome.storage.session.set({[key]: value});
  const scripts = ["detail-extractor.js", "editor-reader.js", "extractor.js", "auto-source.js"];

  if (chrome.sidePanel?.open && chrome.action?.onClicked) {
    chrome.action.onClicked.addListener(tab => {
      if (Number.isInteger(tab.windowId)) chrome.sidePanel.open({windowId: tab.windowId}).catch(console.error);
    });
  }

  async function pageContext(tabId) {
    const tab = await chrome.tabs.get(tabId);
    if (!tab?.url || !/^https?:\/\//i.test(tab.url)) return null;
    const url = new URL(tab.url);
    if (/(?:^|\/)login(?:\/|$)/i.test(url.pathname)) return null;
    const [injection] = await chrome.scripting.executeScript({target: {tabId}, files: ["detail-extractor.js"]});
    if (!injection?.documentId) throw new Error("此浏览器版本无法安全识别作业页，请更新 Edge");
    const [probe] = await chrome.scripting.executeScript({target: {tabId, documentIds: [injection.documentId]}, func: () => ({url: location.href, ...globalThis.HomeworkDetails.extractDocument(document, {metadataOnly: true})})});
    if (probe?.result?.url !== tab.url) throw new Error("作业页正在切换，请稍后再试");
    const {studentName, className, lessonName, lessonTime} = probe.result.metadata;
    const homeworkId = url.origin === HOST && /^\/feedback\/allHomeworks\/edit-course\d+\/?$/.test(url.pathname) ? url.searchParams.get("homeworkId") : null;
    const identity = [studentName, className, lessonName, lessonTime];
    const scope = homeworkId && studentName && (lessonName || lessonTime)
      ? [tabId, url.origin, url.pathname, homeworkId, url.searchParams.get("subjectType"), identity]
      : [tabId, injection.documentId, tab.url, identity];
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(scope)));
    const key = PREFIX + [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
    return {key, tabId, windowId: tab.windowId, documentId: injection.documentId, url: tab.url, metadata: probe.result.metadata, detail: probe.result.detected};
  }

  function samePage(left, right) {
    return left?.key === right?.key && left?.documentId === right?.documentId && left?.url === right?.url;
  }

  async function verify(message) {
    const [active] = await chrome.tabs.query({active: true, windowId: message.windowId});
    if (active?.id !== message.tabId) throw new Error("当前标签已切换，请在侧栏核对学生");
    const context = await pageContext(message.tabId);
    if (!context || context.key !== message.key || context.documentId !== message.documentId) throw new Error("作业页、学生或课次已变化，请核对后再操作");
    return context;
  }

  async function invoke(page, operation, ...args) {
    const target = {tabId: page.tabId, documentIds: [page.documentId]};
    const [execution] = await chrome.scripting.executeScript({target, world: "MAIN", args: [operation, page.url, args, page.metadata], func: (method, url, values, expected) => {
      if (location.href !== url) throw new Error("作业页已切换");
      const {metadata} = globalThis.HomeworkDetails.extractDocument(document, {metadataOnly: true});
      if (["studentName", "className", "lessonName", "lessonTime"].some(key => metadata[key] !== expected[key])) throw new Error("学生或课次已切换");
      return globalThis.HomeworkAutoSources[method](document, ...values);
    }});
    if (!execution?.result) throw new Error("作业页未返回结果，请核对当前页面");
    return execution.result;
  }

  async function prepare(page) {
    await chrome.scripting.executeScript({target: {tabId: page.tabId, documentIds: [page.documentId]}, world: "MAIN", files: scripts});
  }

  async function pump(page, initial) {
    const task = {page, stop: false};
    running.set(page.key, task);
    let state = initial;
    try {
      await set(page.key, {...state, running: true});
      while (!task.stop && state.status === "ready") {
        if (!samePage(await pageContext(page.tabId), page)) throw new Error("作业页已切换，返回后可继续读取");
        if (task.stop) break;
        state = await invoke(page, "advance", state);
        await set(page.key, {...state, running: !task.stop && state.status === "ready"});
      }
      if (task.stop && state.status === "ready") await set(page.key, {...state, status: "stopped", message: "已停止读取，可以从当前进度继续", running: false});
    } catch (error) {
      const interrupted = {...state, running: false, status: "interrupted", message: error.message || String(error)};
      try { await set(page.key, interrupted); }
      catch {
        // Let an open panel retain the checkpoint even if browser session storage is full.
        chrome.runtime.sendMessage({type: "homework-sidebar-storage-error", key: page.key, state: interrupted}).catch(() => {});
      }
    } finally { running.delete(page.key); }
  }

  async function draft(message) {
    if (!/^homeworkSidebar:[0-9a-f]{64}$/.test(message.key)) throw new Error("草稿来源无效");
    const key = `${message.key}:draft`;
    const previous = writes.get(key) || Promise.resolve();
    const next = previous.catch(() => {}).then(async () => {
      const data = await get(key) || {};
      if (message.paste) {
        const {jobId, itemId, text, complete} = message.paste;
        if (typeof jobId !== "string" || !/^\d+$/.test(itemId) || typeof text !== "string" || text.length > 500000) throw new Error("候补代码最多支持 500000 字符");
        data.paste = {jobId, itemId, text, complete: complete === true};
      }
      if (message.review) data.review = message.review;
      await set(key, data);
    });
    writes.set(key, next);
    try { await next; } finally { if (writes.get(key) === next) writes.delete(key); }
  }

  async function handle(message) {
    if (message.action === "draft") { await draft(message); return {}; }
    if (message.action === "context") {
      const [tab] = await chrome.tabs.query({active: true, windowId: message.windowId});
      if (!tab || !Number.isInteger(tab.id)) return {};
      const page = await pageContext(tab.id);
      if (!page) return {tabId: tab.id, unavailable: true, hasUrl: Boolean(tab.url)};
      const [state, savedDraft] = await Promise.all([get(page.key), get(`${page.key}:draft`)]);
      return {page, state: state ? {...state, running: running.has(page.key) && state.running} : null, draft: savedDraft};
    }
    const page = await verify(message);
    if (message.action === "verify") return {page};
    if (message.action === "stop") {
      const task = running.get(page.key);
      if (task && samePage(task.page, page)) {
        task.stop = true;
        await invoke(page, "stop");
      }
      return {};
    }
    if (actions.has(page.key) || running.has(page.key)) throw new Error("本页正在读取，请等待或先停止");
    actions.add(page.key);
    try {
      let state = await get(page.key);
      await prepare(page);
      if (message.action === "scan") {
        const snapshot = await invoke(page, "capture");
        const result = {id: crypto.randomUUID(), status: "scanned", snapshot, running: false};
        await set(page.key, result); return {state: result};
      }
      if (message.action === "start") state = await invoke(page, "start", {stepped: true, wrongOnly: true, expandQuestions: true});
      else {
        if (!state?.items || state.id !== message.jobId) throw new Error("采集任务已变化，请重新打开本页进度");
        if (message.action === "reopen") { await invoke(page, "reopen", state); return {}; }
        if (["paste", "skip"].includes(message.action)) {
          state = await invoke(page, "supplement", state, {jobId: state.id, itemId: message.itemId, action: message.action, text: message.text, complete: message.complete});
        } else if (message.action === "continue" && ["ready", "interrupted", "stopped"].includes(state.status)) {
          state = {...state, status: "ready"};
        } else throw new Error("当前任务无法继续，请核对题目进度");
      }
      await set(page.key, state);
      if (state.status === "ready") void pump(page, state);
      return {state};
    } finally { actions.delete(page.key); }
  }

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.type !== "homework-sidebar") return false;
    if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL("popup.html")) {
      reply({ok: false, error: "仅插件侧栏可操作本次采集"});
      return false;
    }
    handle(message).then(result => reply({ok: true, ...result}), error => reply({ok: false, error: error.message || String(error)}));
    return true;
  });
})();
