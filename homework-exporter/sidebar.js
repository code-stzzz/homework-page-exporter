"use strict";

globalThis.HomeworkSidebar = (() => {
  const sitePermission = "https://new-teacher-vip.xiaomawang.com/*";
  const metadataFields = ["className", "lessonName", "scope", "studentName", "lessonTime", "submittedAt", "lessonDate"];
  let windowId, tabId, page, state, savedDraft, pendingKey, collapsedKey, baseline, rendered, revision = 0;
  let rendering = false, inFlight = false, recoveryDirty = false, siteGranted = false;
  const draftWrites = new Map();
  const draftCache = new Map();
  const declinedTabs = new Set();
  const enabled = () => Boolean(globalThis.chrome?.sidePanel && !location.hash.startsWith("#manual="));

  async function request(action, fields = {}) {
    const binding = page ? {key: page.key, tabId: page.tabId, documentId: page.documentId} : {};
    const result = await chrome.runtime.sendMessage({type: "homework-sidebar", action, windowId, ...binding, ...fields});
    if (!result?.ok) throw new Error(result?.error || "侧栏未收到作业页结果");
    return result;
  }

  function putDraft(fields) {
    if (!page) return Promise.resolve();
    const {key} = page;
    const data = structuredClone(fields);
    draftCache.set(key, {...draftCache.get(key), ...data});
    // Dispatch immediately so the last keystroke reaches the worker even if the sidebar closes.
    const write = request("draft", {key, ...data});
    draftWrites.set(key, write);
    write.catch(error => { if (page?.key === key) notice(`草稿暂未保存。${error.message}`, "error"); })
      .finally(() => { if (draftWrites.get(key) === write) draftWrites.delete(key); });
    return write;
  }

  function saveReview() {
    if (rendering || !enabled() || !page || !state?.snapshot || !snapshot || isDemo) return;
    const values = Object.fromEntries(metadataFields.map(id => [id, $(id).value]));
    const blocks = snapshot.detail?.sourceCodeBlocks;
    const review = {id: state.id, revision: rendered, mode: $("mode").value, values, table: $("table").value, ...options(),
      manual: {question: $("manualQuestion").value, kind: $("manualKind").value, language: $("manualLanguage").value, text: $("manualCode").value, complete: $("manualComplete").checked}};
    if (blocks && JSON.stringify(blocks) !== baseline) review.blocks = blocks;
    savedDraft = {...savedDraft, review};
    void putDraft({review});
  }

  function savePaste() {
    if (!state?.pendingManual) return Promise.resolve();
    const paste = {jobId: state.id, itemId: state.pendingManual.itemId, text: $("sidebarCode").value, complete: $("sidebarComplete").checked};
    savedDraft = {...savedDraft, paste};
    return putDraft({paste});
  }

  function reset() {
    page = state = savedDraft = pendingKey = collapsedKey = rendered = undefined;
    recoveryDirty = false; inFlight = false;
    clearSnapshot();
    $("sidebarRecovery").hidden = $("autoProgress").hidden = $("sidebarOutput").hidden = $("sidebarContinue").hidden = true;
    $("sidebarCode").value = "";
    $("sidebarComplete").checked = false;
    $("sidebarStudent").textContent = "";
    $("sidebarStage").textContent = "待机";
    setControls();
  }

  function setControls() {
    const locked = inFlight || Boolean(state?.running);
    autoControls(locked);
    $("stopAuto").disabled = !state?.running;
    $("scan").disabled = $("autoSource").disabled = !page || locked || Boolean(state?.pendingManual);
    $("sidebarContinue").disabled = locked;
    for (const id of ["sidebarPaste", "sidebarSkip", "sidebarReopen", "sidebarLater", "sidebarCode", "sidebarComplete"]) $(id).disabled = locked;
  }

  function showReview(revisionKey) {
    const review = savedDraft?.review;
    const matching = review?.id === state.id && review.revision === revisionKey;
    rendering = true;
    try {
      baseline = JSON.stringify(state.snapshot.detail?.sourceCodeBlocks);
      const value = structuredClone(state.snapshot);
      if (matching && review.blocks && value.detail) value.detail.sourceCodeBlocks = structuredClone(review.blocks);
      $("mode").value = state.items ? "detail" : (review?.mode || $("mode").value);
      showSnapshot(value);
      if (review && snapshot) {
        for (const id of metadataFields) if (review.values?.[id] !== undefined) $(id).value = review.values[id];
        if (currentMode === "table" && matching && snapshot.tables[Number(review.table)]) {
          $("table").value = review.table; chooseTable(review.table);
          $("nameColumn").value = String(review.nameIndex);
          selectedRows = new Set(review.rowIndexes); selectedQuestions = new Set(review.questionIndexes);
          renderQuestions(); renderStudents();
        }
        if (review.manual && currentMode === "detail") {
          const {question, kind, language, text, complete} = review.manual;
          $("manualQuestion").value = question; $("manualKind").value = kind; $("manualLanguage").value = language;
          $("manualCode").value = text; $("manualComplete").checked = complete; updateManualAction();
        }
        updatePreview();
      }
    } finally { rendering = false; }
    rendered = revisionKey;
    $("sidebarOutput").hidden = !snapshot;
  }

  function render(next) {
    state = next;
    setControls();
    if (!state) return;
    const revisionKey = JSON.stringify([state.id, state.status, state.cursor, state.pendingManual?.itemId]);
    if (!state.running && state.snapshot && rendered !== revisionKey) showReview(revisionKey);
    const pending = state.pendingManual;
    const canContinue = !state.running && ["ready", "stopped", "interrupted"].includes(state.status);
    $("sidebarStage").textContent = state.running ? `读取中 · ${state.processed ?? 0}/${state.total ?? 0}` : pending ? `待补充 · ${state.processed}/${state.total}` : canContinue ? "已暂停" : state.status === "scanned" ? "待核对" : `完成 · ${state.processed}/${state.total}`;
    $("sidebarContinue").hidden = !canContinue;
    if (state.items) showAutoProgress(state, () => {
      collapsedKey = undefined;
      $("sidebarRecovery").hidden = false;
      $("sidebarCode").focus();
    });
    else $("autoProgress").hidden = true;
    const key = pending && `${state.id}:${pending.itemId}`;
    $("sidebarRecovery").hidden = !key || state.running || key === collapsedKey;
    if (key && key !== pendingKey) {
      const matching = savedDraft?.paste?.jobId === state.id && savedDraft.paste.itemId === pending.itemId;
      $("sidebarCode").value = matching ? savedDraft.paste.text : "";
      $("sidebarComplete").checked = matching && savedDraft.paste.complete;
      $("sidebarQuestion").textContent = `${pending.questionNumber ? `第 ${pending.questionNumber} 题 · ` : ""}${pending.questionTitle}`;
      $("sidebarReason").textContent = pending.reason;
      recoveryDirty = false;
      if (!$("sidebarRecovery").hidden) $("sidebarRecovery").scrollIntoView?.({block: "nearest"});
    }
    pendingKey = key;
  }

  async function refresh(clear = false) {
    const version = ++revision;
    if (clear) reset();
    try {
      const [result, granted] = await Promise.all([request("context"), chrome.permissions.contains({origins: [sitePermission]})]);
      if (revision !== version) return;
      siteGranted = granted;
      $("authorizeSidebar").hidden = granted || (!result.page && result.hasUrl) || Boolean(result.page && new URL(result.page.url).origin !== new URL(sitePermission).origin);
      if (!result.page) {
        reset(); tabId = result.tabId;
        globalThis.HomeworkBatchPanel?.context(windowId, null);
        notice(result.hasUrl ? "请打开已登录的作业页，侧栏会跟随当前标签。" : "打开小码王作业页后可以授权。其他网站请点击工具栏的插件图标授权当前标签。");
        return;
      }
      const changed = page?.key !== result.page.key || page?.documentId !== result.page.documentId || page?.url !== result.page.url;
      if (changed) reset();
      page = result.page; tabId = page.tabId;
      globalThis.HomeworkBatchPanel?.context(windowId, page);
      await draftWrites.get(page.key)?.catch(() => {});
      if (revision !== version) return;
      if (changed) savedDraft = {...result.draft, ...draftCache.get(page.key)};
      const metadata = page.metadata || {};
      $("sidebarStudent").textContent = [metadata.studentName, metadata.className, metadata.lessonName || metadata.lessonTime].filter(Boolean).join(" · ");
      render(result.state);
      if (!result.state && changed) notice("侧栏已就绪。点击读取当前作业页面，或开始逐题读取源码。");
    } catch (error) {
      if (revision === version) { reset(); notice(error.message, "error"); }
    }
  }

  async function perform(action, extra = {}) {
    if (inFlight || !page) return;
    const binding = page;
    inFlight = true; setControls();
    try {
      const result = await request(action, {jobId: state?.id, ...extra});
      if (page?.key !== binding.key || page.documentId !== binding.documentId) return;
      if (result.state) await refresh();
      if (action === "reopen") notice("请在作业页查看本题源码，复制后粘贴到侧栏。");
    } catch (error) {
      if (page?.key === binding.key && page.documentId === binding.documentId) notice(error.message, "error");
    } finally {
      if (page?.key === binding.key && page.documentId === binding.documentId) { inFlight = false; setControls(); }
    }
  }

  async function submit(action) {
    if (!state?.pendingManual || inFlight) return;
    const text = $("sidebarCode").value;
    if (action === "paste" && (!text.trim() || text.length > 500000)) {
      notice(text.trim() ? "单段代码最多支持 500000 字符。" : "请先粘贴当前题目的学生源码。", "error");
      $("sidebarCode").focus(); return;
    }
    if (action === "skip" && text.trim() && !window.confirm("本题已有粘贴草稿，确定跳过？")) return;
    await perform(action, {itemId: state.pendingManual.itemId, text, complete: $("sidebarComplete").checked});
  }

  async function authorize() {
    try {
      const granted = await chrome.permissions.request({origins: [sitePermission]});
      await refresh(true);
      if (!granted) notice("未授权。可返回作业页，点击 Edge 工具栏的插件图标临时授权当前标签。");
    } catch (error) { notice(error.message, "error"); }
  }

  async function read(action) {
    if (!page || inFlight || state?.running) return;
    if (!siteGranted && !declinedTabs.has(page.tabId) && new URL(page.url).origin === new URL(sitePermission).origin) {
      const binding = page;
      try {
        siteGranted = await chrome.permissions.request({origins: [sitePermission]});
        if (page?.key !== binding.key || page?.documentId !== binding.documentId) return;
        $("authorizeSidebar").hidden = siteGranted;
        if (!siteGranted) {
          notice("未授权整个站点。已由工具栏临时授权的当前标签仍可读取，再点一次读取即可。");
          declinedTabs.add(binding.tabId);
          return;
        }
      } catch (error) { notice(error.message, "error"); return; }
    }
    await perform(action);
  }

  async function initialize() {
    document.body.classList.add("sidebar");
    $("sidebarStatus").hidden = false;
    $("openManual").textContent = "手动补充源码";
    $("openManual").addEventListener("click", () => {
      if (state?.pendingManual) {
        collapsedKey = undefined; $("sidebarRecovery").hidden = false; $("sidebarCode").focus();
      } else if (snapshot && currentMode === "detail") $("manualCode").focus();
      else notice("先读取学生作业页面，再手动补充源码。");
    });
    $("authorizeSidebar").addEventListener("click", authorize);
    $("sidebarContinue").addEventListener("click", () => perform("continue"));
    $("sidebarReopen").addEventListener("click", () => perform("reopen"));
    $("sidebarPaste").addEventListener("click", () => submit("paste"));
    $("sidebarSkip").addEventListener("click", () => submit("skip"));
    $("sidebarLater").addEventListener("click", async () => {
      try {
        if (recoveryDirty) await savePaste();
        collapsedKey = pendingKey; $("sidebarRecovery").hidden = true;
      } catch { /* Keep the draft visible when it could not be saved. */ }
    });
    $("sidebarCode").addEventListener("input", () => {
      recoveryDirty = true; $("sidebarComplete").checked = false; void savePaste();
    });
    $("sidebarComplete").addEventListener("change", () => { recoveryDirty = true; void savePaste(); });
    windowId = (await chrome.windows.getCurrent()).id;
    chrome.tabs.onActivated.addListener(event => { if (event.windowId === windowId) { tabId = event.tabId; void refresh(true); } });
    chrome.tabs.onUpdated.addListener((id, change) => {
      if (id === tabId && change.status === "loading") { ++revision; reset(); return; }
      if (id === tabId && (change.status === "complete" || change.url)) void refresh(Boolean(change.url));
    });
    chrome.tabs.onRemoved.addListener(id => { if (id === tabId) void refresh(true); });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "session" && page && changes[page.key]?.newValue) render(changes[page.key].newValue);
    });
    chrome.runtime.onMessage.addListener(message => {
      if (page && message?.type === "homework-sidebar-storage-error" && page.key === message.key) {
        render(message.state); notice("本次进度超过会话草稿容量。请先导出已经读取的内容。", "error");
      }
    });
    window.addEventListener("focus", () => { void refresh(); });
    await refresh(true);
  }

  return {enabled, initialize, perform, read, saveReview,
    verify: async () => { if (!page) throw new Error("请先打开作业页"); return (await request("verify")).page; }};
})();
