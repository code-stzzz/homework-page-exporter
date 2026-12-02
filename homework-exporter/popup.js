"use strict";

const $ = id => document.getElementById(id);
let snapshot = null;
let currentTable = null;
let selectedQuestions = new Set();
let selectedRows = new Set();
let currentReport = null;
let busy = false;
let currentMode = "table";
let isDemo = false;
let autoPollTimer = null;
let autoPollVersion = 0;
let manualContext = null;
let editingSource = null;
const watchedAutoJobs = new Set();
let activeAutoJob = null;
async function registerAuto(state, tabId, force = false) {
  if (!globalThis.chrome?.runtime?.sendMessage || (!state.running && !state.pendingManual)) return;
  if (!force && watchedAutoJobs.has(state.id)) return;
  try {
    const result = await chrome.runtime.sendMessage({type: "homework-source-recovery", action: force ? "open" : "watch", tabId, jobId: state.id});
    if (!result?.ok) throw new Error(result?.error || "补充窗口未返回结果");
    watchedAutoJobs.add(state.id);
  } catch (error) { notice(`手动窗口未打开：${error.message}。可点失败题目旁的“手动补充本题”重试。`, "error"); }
}
async function sourceTab() {
  if (HomeworkSidebar.enabled()) return HomeworkSidebar.verify();
  if (!manualContext) return (await chrome.tabs.query({active: true, currentWindow: true}))[0];
  const tab = await chrome.tabs.get(manualContext.sourceTabId);
  if (tab?.url !== manualContext.sourceUrl) throw new Error("原作业网页已关闭或切换，请回到当前学生页面重新打开手动补充窗口。");
  return tab;
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function notice(message, kind = "info") { $("notice").textContent = message; $("notice").dataset.kind = kind; }
function invalidate() { $("confirmed").checked = false; $("downloadMd").disabled = true; $("downloadJson").disabled = true; $("saveArchive").disabled = true; $("archiveStatus").textContent = isDemo ? "演示数据仅供预览，不存入采集档案。" : "核对后点击保存，可在采集档案中按日期和班级汇总。"; }
function clearSnapshot() {
  snapshot = null; currentTable = null; currentReport = null;
  invalidate(); $("workspace").hidden = true; $("empty").hidden = false;
}
function fillSelect(target, items, value) {
  target.replaceChildren();
  for (const item of items) {
    const option = element("option", item.label);
    option.value = String(item.value);
    target.append(option);
  }
  target.value = String(value);
}
function chooseTable(index) {
  currentTable = snapshot.tables[Number(index)];
  selectedQuestions = new Set(currentTable.suggestedQuestions);
  selectedRows = new Set(currentTable.rows.map(row => row.index));
  fillSelect($("nameColumn"), [{value: -1, label: "请选择姓名列"}, ...currentTable.columns.map(c => ({value: c.index, label: c.title}))], currentTable.nameIndex);
  renderQuestions(); renderStudents(); updatePreview();
}
function renderQuestions() {
  const nameIndex = Number($("nameColumn").value);
  selectedQuestions.delete(nameIndex);
  $("questions").replaceChildren();
  for (const column of currentTable.columns.filter(c => c.index !== nameIndex)) {
    const label = element("label");
    const input = element("input"); input.type = "checkbox"; input.checked = selectedQuestions.has(column.index);
    input.addEventListener("change", () => {
      if (input.checked) selectedQuestions.add(column.index); else selectedQuestions.delete(column.index);
      renderStudents(); updatePreview();
    });
    label.append(input, element("span", column.title)); $("questions").append(label);
  }
}
function options() {
  return {nameIndex: Number($("nameColumn").value), questionIndexes: [...selectedQuestions], rowIndexes: [...selectedRows], className: $("className").value, lessonName: $("lessonName").value, scope: $("scope").value, studentName: $("studentName").value, lessonTime: $("lessonTime").value, submittedAt: $("submittedAt").value, lessonDate: $("lessonDate").value};
}
function renderStudents() {
  $("students").replaceChildren();
  let all;
  try { all = HomeworkReport.build(snapshot, currentTable, {...options(), rowIndexes: null}).students; }
  catch { all = currentTable.rows.map(row => ({rowIndex: row.index, name: row.cells[Number($("nameColumn").value)]?.text || `第 ${row.index + 1} 行`, counts: null})); }
  for (const student of all) {
    const row = element("tr");
    const first = element("td"); const input = element("input"); input.type = "checkbox"; input.checked = selectedRows.has(student.rowIndex); input.setAttribute("aria-label", `保留 ${student.name}`);
    input.addEventListener("change", () => {
      if (input.checked) selectedRows.add(student.rowIndex); else selectedRows.delete(student.rowIndex);
      updatePreview(); updateAllRows();
    });
    first.append(input); row.append(first, element("td", student.name));
    if (student.counts) {
      const c = student.counts;
      for (const value of [student.assigned ?? "待核对", `${c.unknown ? "≥" : ""}${student.submitted}`, c.passed, c.failed, c.pending, c.unknown]) row.append(element("td", String(value), value === "待核对" ? "uncertain" : ""));
    } else for (let i = 0; i < 6; i++) row.append(element("td", "—"));
    $("students").append(row);
  }
  updateAllRows();
}
function updateAllRows() {
  $("allRows").checked = selectedRows.size === currentTable.rows.length;
  $("allRows").indeterminate = selectedRows.size > 0 && selectedRows.size < currentTable.rows.length;
}
function updatePreview() {
  if (!snapshot) return;
  if (currentMode === "detail") {
    invalidate(); currentReport = null;
    try { currentReport = HomeworkReport.buildDetail(snapshot, options()); currentReport.lessonDate = $("lessonDate").value; $("markdown").value = HomeworkReport.markdown(currentReport); }
    catch (error) { $("markdown").value = ""; notice(error.message, "error"); }
    HomeworkSidebar.saveReview();
    return;
  }
  invalidate(); currentReport = null;
  $("count").textContent = `${selectedRows.size} / ${currentTable.rows.length} 人`;
  $("warnings").replaceChildren();
  for (const warning of [...snapshot.warnings, ...currentTable.warnings]) $("warnings").append(element("p", warning));
  try {
    currentReport = HomeworkReport.build(snapshot, currentTable, options());
    currentReport.lessonDate = $("lessonDate").value;
    $("markdown").value = HomeworkReport.markdown(currentReport);
    const unknown = currentReport.students.reduce((sum, student) => sum + student.counts.unknown, 0);
    if (unknown) $("warnings").append(element("p", `有 ${unknown} 个单元格待核对；导出会保留原文和识别依据。`));
  } catch (error) {
    $("markdown").value = "";
    $("warnings").append(element("p", error.message));
  }
  HomeworkSidebar.saveReview();
}
function showSnapshot(value, demo = false) {
  snapshot = value;
  editingSource = null;
  $("manualCode").value = ""; $("manualComplete").checked = false; $("manualQuestion").value = ""; $("manualKind").value = "student";
  isDemo = demo;
  snapshot.tables ||= [];
  currentMode = $("mode").value === "auto" ? (snapshot.detail?.detected || (!snapshot.tables.length && snapshot.detail?.bodyMarkdown) ? "detail" : "table") : $("mode").value;
  if (currentMode === "table" && !snapshot.tables.length) {
    clearSnapshot();
    notice("没有识别到表格。如果这是单个学生的详情页，请把读取类型切换为“学生作业详情／页面正文”，再重新读取。", "error");
    return;
  }
  if (currentMode === "detail" && !snapshot.detail?.bodyMarkdown) {
    clearSnapshot(); notice("没有读取到页面正文，请打开作业详情并展开内容后重试。", "error"); return;
  }
  $("workspace").hidden = false; $("empty").hidden = true; $("demoBanner").hidden = !demo;
  $("tablePanel").hidden = $("tableReview").hidden = currentMode !== "table";
  $("detailPanel").hidden = $("detailReview").hidden = currentMode !== "detail";
  const metadata = currentMode === "detail" ? snapshot.detail.metadata || {} : {};
  $("className").value = metadata.className || (demo ? "演示班级（虚构）" : "");
  $("lessonName").value = metadata.lessonName || (demo ? "演示课次" : "");
  $("studentName").value = metadata.studentName || "";
  $("lessonTime").value = metadata.lessonTime || "";
  $("submittedAt").value = metadata.submittedAt || "";
  $("lessonDate").value = HomeworkArchive.suggestedDate({...metadata, capturedAt: snapshot.capturedAt});
  $("dateHint").textContent = HomeworkArchive.day(metadata.lessonTime) ? "日期来自页面上课时间，请对照页面核对后归档。" : "未识别到上课日期，暂用采集日期；请改成实际作业／上课日期再归档。";
  $("scope").value = demo ? "虚构演示数据，不用于实际反馈" : "";
  $("confirmLabel").textContent = currentMode === "detail" ? "我已核对学生、课次、题目正文和代码，并确认本次采集范围。" : "我已核对姓名列、题目列、学生人数及状态。";
  $("source").textContent = `${snapshot.pageTitle} · ${snapshot.source}`;
  if (currentMode === "detail") {
    renderDetail(); updatePreview();
    notice(demo ? "已载入虚构作业详情演示。真实页面请点击上方读取按钮。" : `已读取作业详情正文，识别到 ${snapshot.detail.questions.length} 道题的边界。请展开 Markdown 全文核对。`, "success");
    return;
  }
  fillSelect($("table"), snapshot.tables.map((table, i) => ({value: i, label: `${table.label} · ${table.rows.length} 行 × ${table.columns.length} 列`})), 0);
  const best = snapshot.tables.reduce((chosen, table, i) => {
    const score = (table.nameIndex >= 0 ? 100 : 0) + table.suggestedQuestions.length;
    const previous = snapshot.tables[chosen];
    return score > (previous.nameIndex >= 0 ? 100 : 0) + previous.suggestedQuestions.length ? i : chosen;
  }, 0);
  $("table").value = String(best); chooseTable(best);
  notice(demo ? "已载入虚构演示数据。安装后可点击上方按钮读取真实作业页面。" : `已读取 ${snapshot.tables.length} 个表格。请核对下方列选择和学生人数。`, "success");
}
function renderDetail() {
  const detail = snapshot.detail;
  $("detailCount").textContent = `${detail.questions.length} 道可识别题目`;
  $("detailMetrics").textContent = Object.entries({题目总数: detail.summary.total, 答对: detail.summary.correct, 答错: detail.summary.wrong, 创作题: detail.summary.creative}).filter(([, value]) => value).map(([label, value]) => `${label} ${value}`).join(" · ") || "页面正文已读取，统计信息请在全文中核对。";
  $("detailWarnings").replaceChildren(...detail.warnings.map(warning => element("p", warning)));
  $("detailQuestions").replaceChildren();
  for (const question of detail.questions) {
    const item = element("li", `第 ${question.number} 题 · ${question.title}`);
    const states = {correct: "答对", incorrect: "答错", unknown: "待核对"};
    item.append(element("small", `${question.type} · ${question.requirement} · ${question.codeBlocks.length} 个文本代码块 · 首次${states[question.initialResult]}／最新${states[question.latestResult]}`));
    $("detailQuestions").append(item);
  }
  const sources = detail.sourceCodeBlocks || [];
  $("sourceCodePanel").hidden = !sources.length;
  $("sourceCodeList").replaceChildren();
  for (const [index, block] of sources.entries()) {
    const card = element("section", undefined, "source-code-card");
    card.append(element("strong", `代码 ${index + 1} · ${block.dialogTitle || "源码窗口"}`));
    card.append(element("p", `${block.method || "页面文本"} · ${block.complete ? (block.manual ? "老师已核对完整" : "已读取完整文本值，请对照核对") : "可能仅有部分代码，需核对完整性"}`));
    const fields = element("div", undefined, "fields two");
    const questionLabel = element("label", "所属题目"); const questionSelect = element("select");
    questionSelect.setAttribute("aria-label", `代码${index + 1}所属题目`);
    fillSelect(questionSelect, [{value: "", label: "题目未确认"}, ...detail.questions.map(q => ({value: q.number, label: `第${q.number}题 · ${q.title}`}))], block.questionNumber || "");
    questionSelect.addEventListener("change", () => {
      const question = detail.questions.find(q => String(q.number) === questionSelect.value);
      block.questionNumber = question?.number || null; block.questionTitle = question?.title || "";
      block.association = question ? "老师在插件中手动核对题目" : "题目未确认";
      updatePreview();
    });
    questionLabel.append(questionSelect);
    const kindLabel = element("label", "代码来源"); const kindSelect = element("select");
    kindSelect.setAttribute("aria-label", `代码${index + 1}来源`);
    fillSelect(kindSelect, [{value: "unknown", label: "来源待核对"}, {value: "student", label: "学生提交源码"}, {value: "reference", label: "答案解析／参考代码"}], block.sourceKind || "unknown");
    kindSelect.addEventListener("change", () => { block.sourceKind = kindSelect.value; updatePreview(); });
    kindLabel.append(kindSelect); fields.append(questionLabel, kindLabel); card.append(fields);
    const preview = element("textarea"); preview.readOnly = true; preview.spellcheck = false; preview.value = block.text; preview.setAttribute("aria-label", `代码${index + 1}预览`);
    card.append(preview);
    const actions = element("div", undefined, "download-actions");
    const edit = element("button", "编辑／重新粘贴", "secondary");
    edit.addEventListener("click", () => {
      editingSource = block;
      $("manualQuestion").value = String(block.questionNumber || "");
      $("manualKind").value = block.sourceKind || "unknown";
      $("manualLanguage").value = ["cpp", "python", ""].includes(block.language) ? block.language : "";
      $("manualCode").value = block.text; $("manualComplete").checked = false;
      updateManualAction(); $("manualCode").focus();
    });
    const remove = element("button", "移除这段代码", "secondary");
    remove.addEventListener("click", () => {
      detail.sourceCodeBlocks = sources.filter(value => value !== block);
      if (editingSource === block) resetManualForm();
      renderDetail(); updatePreview(); $("manualStatus").textContent = "已移除这段代码，请重新核对后保存或导出。";
    });
    actions.append(edit, remove); card.append(actions); $("sourceCodeList").append(card);
  }
  const selected = $("manualQuestion").value;
  fillSelect($("manualQuestion"), [{value: "", label: "请选择所属题目"}, ...detail.questions.map(q => ({value: q.number, label: `第${q.number}题 · ${q.title}`}))], selected);
  if (!$("manualQuestion").value) $("manualQuestion").value = "";
  updateManualAction();
}
function updateManualAction() {
  const exists = snapshot?.detail?.sourceCodeBlocks?.some(block => String(block.questionNumber) === $("manualQuestion").value && block.sourceKind === $("manualKind").value);
  $("addManualSource").textContent = editingSource ? "保存修改（替换本题同来源代码）" : exists ? "替换本题已有的同来源代码" : "添加本题源码";
  $("cancelManualEdit").hidden = !editingSource;
}
function resetManualForm() {
  editingSource = null; $("manualCode").value = ""; $("manualComplete").checked = false; updateManualAction();
}
function addManualSource() {
  try {
    if (busy || currentMode !== "detail" || !snapshot?.detail) throw new Error("请先读取单个学生的作业详情。");
    const question = snapshot.detail.questions.find(q => String(q.number) === $("manualQuestion").value);
    if (!question) throw new Error("请选择代码所属题目。");
    const code = $("manualCode").value.replace(/\r\n?/g, "\n");
    if (!code.trim()) throw new Error("请先粘贴从源码弹窗复制的代码。");
    if (code.length > 500000) throw new Error("单段代码超过500000字符，请核对粘贴内容；尚未修改原代码。");
    const kind = $("manualKind").value;
    const sources = snapshot.detail.sourceCodeBlocks || [];
    const replaced = sources.filter(block => block === editingSource || (block.questionNumber === question.number && block.sourceKind === kind));
    const block = {text: code, language: $("manualLanguage").value, sourceKind: kind, questionNumber: question.number, questionTitle: question.title, dialogTitle: "老师手动补充", method: "老师从源码弹窗手动复制粘贴", manual: true, complete: $("manualComplete").checked, association: "老师在插件中手动选择题目并粘贴", collectedAt: new Date().toISOString()};
    snapshot.detail.sourceCodeBlocks = [...sources.filter(value => !replaced.includes(value)), block];
    resetManualForm(); renderDetail(); updatePreview();
    $("manualStatus").textContent = `已${replaced.length ? "替换" : "添加"}第${question.number}题代码，已进入 Markdown／JSON 预览。请核对后保存到采集档案或下载。`;
  } catch (error) { $("manualStatus").textContent = error.message || String(error); }
}
async function openQuestionSource() {
  try {
    if (busy || isDemo || !snapshot?.detail) throw new Error("请先读取真实学生的作业详情。");
    const question = snapshot.detail.questions.find(q => String(q.number) === $("manualQuestion").value);
    if (!question) throw new Error("请先选择所属题目。");
    const tab = await sourceTab();
    const target = tab.documentId ? {tabId: tab.tabId, documentIds: [tab.documentId]} : {tabId: tab.id};
    await chrome.scripting.executeScript({target, world: "MAIN", files: ["detail-extractor.js", "editor-reader.js", "extractor.js", "auto-source.js"]});
    const results = await chrome.scripting.executeScript({target, world: "MAIN", args: [{url: manualContext?.sourceUrl || tab.url, metadata: snapshot.detail.metadata, questionNumber: question.number}], func: request => globalThis.HomeworkAutoSources.open(document, request)});
    if (!results[0]?.result) throw new Error("网页未返回打开结果，请在原网页手动点击“查看源码”。");
    if (!tab.documentId) await chrome.tabs.update(tab.id, {active: true});
    if (chrome.windows?.update && tab.windowId !== undefined) await chrome.windows.update(tab.windowId, {focused: true});
    $("manualStatus").textContent = `已打开第${question.number}题入口。请等学生代码加载后复制，返回本窗口粘贴；下题前先关闭网页源码弹窗。`;
  } catch (error) { $("manualStatus").textContent = error.message || String(error); }
}
async function openManual() {
  if (busy) return;
  try {
    if (!globalThis.chrome?.storage?.session || !chrome.windows?.create) throw new Error("请在 Edge 中使用已安装的新版插件。");
    if (!snapshot || currentMode !== "detail") { $("mode").value = "detail"; await scan(); }
    if (!snapshot || currentMode !== "detail" || isDemo) throw new Error("请先在真实学生的作业详情页读取，再打开手动补充窗口。");
    const tab = await sourceTab();
    const key = "manualSource-" + crypto.randomUUID();
    await chrome.storage.session.set({[key]: {sourceTabId: tab.id, sourceUrl: tab.url, snapshot, values: options()}});
    try { await chrome.windows.create({url: chrome.runtime.getURL("popup.html") + "#manual=" + key, type: "popup", width: 920, height: 900}); }
    catch (error) { await chrome.storage.session.remove(key); throw error; }
  } catch (error) { notice(error.message || String(error), "error"); }
}
async function initialize() {
  if (HomeworkSidebar.enabled()) { await HomeworkSidebar.initialize(); return; }
  if (!location.hash.startsWith("#manual=")) { await restoreAuto(); return; }
  document.body.classList.add("manual-workbench"); document.title = "手动补充学生源码";
  try {
    const key = location.hash.slice(8);
    const data = (await chrome.storage.session.get(key))[key];
    if (!data?.snapshot?.detail || !data.sourceTabId) throw new Error("手动窗口的临时采集已失效，请从作业网页重新打开插件中的“手动补充源码”。");
    manualContext = data; $("mode").value = "detail"; showSnapshot(data.snapshot);
    for (const id of ["className", "lessonName", "scope", "studentName", "lessonTime", "submittedAt", "lessonDate"]) if (data.values?.[id] !== undefined) $(id).value = data.values[id];
    updatePreview(); await chrome.storage.session.remove(key);
    notice("这是独立的源码补充窗口。切换到网页复制不会关闭它；请核对学生姓名，逐题添加后保存或下载。", "success");
  } catch (error) { notice(error.message || String(error), "error"); }
}
async function scan() {
  if (busy) return;
  busy = true; $("scan").disabled = true; $("demo").disabled = true; $("demoDetail").disabled = true; $("mode").disabled = true;
  clearSnapshot(); notice("正在读取当前页面已加载的作业详情和表格…");
  try {
    if (!globalThis.chrome?.scripting) throw new Error("请先把插件加载到 Edge，再从浏览器工具栏点击插件图标。直接打开 popup.html 无法读取其他网页。");
    const tab = await sourceTab();
    if (!tab?.id || !/^https?:\/\//i.test(tab.url || "")) throw new Error("请切换到已登录的作业网站（http/https页面），再点击插件。浏览器设置、新标签页、PDF和本地文件不属于本版读取范围。");
    if (/\/(?:user\/)?login(?:\/|$|\?)/i.test(new URL(tab.url).pathname)) throw new Error("当前是登录页面，请先在 Edge 正常登录并打开作业详情，再读取。");
    await chrome.scripting.executeScript({target: {tabId: tab.id}, files: ["detail-extractor.js", "extractor.js"]});
    let editors = [], editorReadFailed = false;
    try {
      const modelResults = await chrome.scripting.executeScript({target: {tabId: tab.id}, world: "MAIN", func: HomeworkEditors.captureLoadedEditors});
      if (Array.isArray(modelResults[0]?.result)) editors = modelResults[0].result;
    } catch { editorReadFailed = true; }
    const results = await chrome.scripting.executeScript({target: {tabId: tab.id}, args: [{editors, editorReadFailed}], func: options => ({...globalThis.HomeworkExtractor.extractDocument(document), detail: globalThis.HomeworkDetails.extractDocument(document, options)})});
    if (!results[0]?.result) throw new Error("页面没有返回采集内容，请刷新作业页面后重试。");
    showSnapshot(results[0].result);
  } catch (error) {
    clearSnapshot();
    notice(`读取未完成：${error.message || String(error)}`, "error");
  } finally { busy = false; $("scan").disabled = false; $("demo").disabled = false; $("demoDetail").disabled = false; $("mode").disabled = false; }
}
function autoControls(running) {
  busy = running;
  for (const id of ["scan", "autoSource", "openManual", "demo", "demoDetail", "mode", "addManualSource", "openQuestionSource"]) $(id).disabled = running;
  $("stopAuto").disabled = !running;
}
function showAutoProgress(state, reopen) {
  $("autoProgress").hidden = false;
  $("autoMessage").textContent = `${state.message}（已处理 ${state.processed}/${state.total}，取得 ${state.collected} 段代码）`;
  $("autoItems").replaceChildren();
  const labels = {pending: "等待", reading: "读取中", success: "已读取", partial: "部分代码", manual: "已手动补充", skipped: "已跳过", failed: "失败", stopped: "已停止", "not-read": "未读取"};
  for (const item of state.items || []) {
    const row = element("li", `${item.questionTitle}：${labels[item.status] || item.status}${item.reason ? " · " + item.reason : ""}`);
    if (state.pendingManual?.itemId === item.itemId) {
      const button = element("button", "手动补充本题", "secondary recovery-button");
      button.addEventListener("click", reopen || (() => { if (activeAutoJob) registerAuto(state, activeAutoJob.tabId, true); }));
      row.append(button);
    }
    $("autoItems").append(row);
  }
}
async function getAutoState(tabId) {
  let results = await chrome.scripting.executeScript({target: {tabId}, world: "MAIN", func: () => globalThis.HomeworkAutoSources?.status(document) || null});
  if (results[0]?.result?.status === "needs-manual" && !results[0].result.pendingManual) {
    await chrome.scripting.executeScript({target: {tabId}, world: "MAIN", files: ["auto-source.js"]});
    results = await chrome.scripting.executeScript({target: {tabId}, world: "MAIN", func: () => globalThis.HomeworkAutoSources?.status(document) || null});
  }
  return results[0]?.result || null;
}
function acceptAutoState(state, tabId) {
  activeAutoJob = {state, tabId};
  showAutoProgress(state); autoControls(state.running);
  registerAuto(state, tabId);
  if (!state.running) {
    if (state.snapshot) { $("mode").value = "detail"; showSnapshot(state.snapshot); }
    notice(state.message, state.status === "complete" ? "success" : "info");
  } else scheduleAutoPoll(tabId);
}
function scheduleAutoPoll(tabId) {
  clearTimeout(autoPollTimer);
  const version = ++autoPollVersion;
  autoPollTimer = setTimeout(async () => {
    try {
      const state = await getAutoState(tabId);
      if (version !== autoPollVersion) return;
      if (!state) throw new Error("作业页面已切换或任务状态丢失，请回到原作业页检查后重新读取。");
      acceptAutoState(state, tabId);
    } catch (error) { autoControls(false); notice(error.message || String(error), "error"); }
  }, 600);
}
async function startAuto() {
  if (busy) return;
  autoControls(true); notice("正在准备逐题读取当前学生的编程题源码…");
  try {
    if (!globalThis.chrome?.scripting) throw new Error("请在 Edge 中打开已安装的插件后使用逐题读取。");
    const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
    if (!tab?.id || !/^https?:\/\//i.test(tab.url || "") || /\/(?:user\/)?login(?:\/|$)/i.test(new URL(tab.url).pathname)) throw new Error("请先登录并打开当前学生的作业详情页面。");
    await chrome.scripting.executeScript({target: {tabId: tab.id}, world: "MAIN", files: ["detail-extractor.js", "editor-reader.js", "extractor.js", "auto-source.js"]});
    const results = await chrome.scripting.executeScript({target: {tabId: tab.id}, world: "MAIN", func: () => globalThis.HomeworkAutoSources.start(document, {wrongOnly: true})});
    if (!results[0]?.result) throw new Error("页面没有返回任务状态。");
    clearSnapshot(); acceptAutoState(results[0].result, tab.id);
  } catch (error) { autoControls(false); notice(`逐题读取未开始：${error.message || String(error)}`, "error"); }
}
async function stopAuto() {
  $("stopAuto").disabled = true;
  try {
    const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
    const results = await chrome.scripting.executeScript({target: {tabId: tab.id}, world: "MAIN", func: () => globalThis.HomeworkAutoSources?.stop(document) || null});
    if (results[0]?.result) { showAutoProgress(results[0].result); scheduleAutoPoll(tab.id); }
    else throw new Error("原页面任务不可用，请回到开始读取的作业页。");
  } catch (error) { autoControls(false); notice(error.message || String(error), "error"); }
}
async function restoreAuto() {
  if (!globalThis.chrome?.runtime?.id || !chrome.scripting || !chrome.tabs?.query) return;
  try {
    const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
    if (!tab?.id || !/^https?:\/\//i.test(tab.url || "")) return;
    const state = await getAutoState(tab.id);
    if (state && !busy && !snapshot) acceptAutoState(state, tab.id);
  } catch { /* Ordinary pages do not have an automatic collection job. */ }
}
function detailDemoSnapshot() {
  return {schemaVersion: 2, pageTitle: "演示数据 · 学生作业详情", source: "虚构演示（非真实页面）", capturedAt: new Date().toISOString(), tables: [], warnings: [], detail: {
    detected: true, metadata: {studentName: "示例学生甲（虚构）", className: "演示班级（虚构）", lessonName: "第13课-分支结构（三）", lessonTime: "2026-10-24 15:30", submittedAt: "2026-10-24 17:49"}, summary: {total: "2", correct: "1", wrong: "0", creative: "1"}, warnings: ["虚构详情演示，不用于实际反馈。"], attempts: [{label: "首次答题结果", items: [{number: 1, status: "incorrect"}]}, {label: "最新答题结果", items: [{number: 1, status: "correct"}]}],
    questions: [{number: 1, title: "强化训练1", type: "单选题", requirement: "必做", codeBlocks: [], imageCount: 0, initialResult: "incorrect", latestResult: "correct"}, {number: 2, title: "强化训练2", type: "编程题", requirement: "必做", codeBlocks: [{language: "cpp", text: 'if (n % 2 != 0 && n > 10) {\n    cout << "Yes";\n}'}], imageCount: 0, initialResult: "unknown", latestResult: "unknown"}],
    bodyMarkdown: '### 第 1 题 · 强化训练1\n\n必做 · 单选题\n\n请选择正确的判断条件。\n\n☐ A. 示例选项A\n\n☑ B. 示例选项B\n\n答题情况：B\n\n答案：B\n\n答案解析：示例解析文本。\n\n### 第 2 题 · 强化训练2\n\n必做 · 编程题\n\n提交次数：1　正确次数：1　正确率：100%\n\n答案解析：\n\n```cpp\nif (n % 2 != 0 && n > 10) {\n    cout << "Yes";\n}\n```\n\n老师点评：示例点评。'
  }};
}
function demoSnapshot() {
  const cell = (text, status = "unknown") => ({text, status, evidence: status === "unknown" ? "未识别到明确状态" : "虚构演示状态"});
  return {schemaVersion: 1, pageTitle: "演示数据 · 学生作业", source: "演示数据（非真实页面）", capturedAt: new Date().toISOString(), warnings: ["仅为虚构演示，不代表实际学生作业。"], tables: [{id: "demo", label: "课后题完成情况（演示）", nameIndex: 0, suggestedQuestions: [1, 2, 3, 4, 5], warnings: [], columns: ["学生姓名", "基础 / A除B", "基础 / 阶乘之和", "成长 / 麦森数", "挑战 / 天使的起誓", "挑战 / 拓展题"].map((title, index) => ({title, index})), rows: [
    {index: 0, cells: [cell("示例学生甲"), cell("绿点", "passed"), cell("红点", "failed"), cell("灰点", "pending"), cell("－", "unassigned"), cell("绿点", "passed")]},
    {index: 1, cells: [cell("示例学生乙"), cell("绿点", "passed"), cell("绿点", "passed"), cell("绿点", "passed"), cell("－", "unassigned"), cell("")]}
  ]}]};
}
async function download(kind) {
  if (!currentReport || !$("confirmed").checked || busy) return;
  const reviewed = currentReport;
  if (HomeworkSidebar.enabled() && !isDemo) {
    try { await HomeworkSidebar.verify(); }
    catch (error) { notice(error.message, "error"); return; }
    if (reviewed !== currentReport || !$("confirmed").checked) return;
  }
  const content = kind === "md" ? HomeworkReport.markdown(currentReport) : JSON.stringify(currentReport, null, 2) + "\n";
  const blob = new Blob([content], {type: kind === "md" ? "text/markdown;charset=utf-8" : "application/json;charset=utf-8"});
  const url = URL.createObjectURL(blob);
  busy = true;
  try {
    if (!globalThis.chrome?.downloads) throw new Error("请安装到浏览器后使用下载功能；当前仅可查看演示预览。");
    await chrome.downloads.download({url, filename: HomeworkReport.filename(currentReport, kind), saveAs: true});
    notice("已交给浏览器保存。请选择保存位置；文件内容与本次 Markdown 预览一致。", "success");
  } catch (error) { notice(`文件未保存：${error.message || String(error)}`, "error"); }
  finally { busy = false; setTimeout(() => URL.revokeObjectURL(url), 60000); }
}
async function saveArchive() {
  if (!currentReport || !$("confirmed").checked || busy || isDemo) return;
  const reviewed = currentReport;
  busy = true; $("saveArchive").disabled = true;
  try {
    if (HomeworkSidebar.enabled()) await HomeworkSidebar.verify();
    if (reviewed !== currentReport || !$("confirmed").checked) return;
    if (!HomeworkArchive.day($("lessonDate").value)) throw new Error("请填写有效的作业／上课日期后再保存。");
    if (!globalThis.chrome?.runtime?.sendMessage) throw new Error("请将新版插件加载到 Edge 后使用采集档案。");
    const result = await chrome.runtime.sendMessage({type: "homework-archive", action: "save", report: currentReport, classification: {className: $("className").value, lessonDate: $("lessonDate").value}});
    if (!result?.ok) throw new Error(result?.error || "档案没有返回保存结果。");
    $("archiveStatus").textContent = result.duplicate ? "这份采集已在档案中，无需重复保存。" : "已保存到本地采集档案。可继续读取下一个学生，或打开档案汇总导出。";
    notice(result.duplicate ? "已找到相同采集记录，未重复添加。" : "已保存；关闭弹窗后仍可在“采集档案”中查看。", "success");
  } catch (error) { notice(`归档未完成：${error.message || String(error)}`, "error"); }
  finally { busy = false; $("saveArchive").disabled = !currentReport || !$("confirmed").checked || isDemo; }
}
async function openLibrary() {
  try {
    if (!globalThis.chrome?.runtime?.getURL || !chrome.tabs?.create) throw new Error("请在 Edge 中打开已安装的插件，再使用采集档案。");
    await chrome.tabs.create({url: chrome.runtime.getURL("library.html")});
  } catch (error) { notice(error.message || String(error), "error"); }
}

$("scan").addEventListener("click", () => HomeworkSidebar.enabled() ? HomeworkSidebar.read("scan") : scan());
$("autoSource").addEventListener("click", () => HomeworkSidebar.enabled() ? HomeworkSidebar.read("start") : startAuto());
if (!HomeworkSidebar.enabled()) $("openManual").addEventListener("click", openManual);
$("addManualSource").addEventListener("click", async () => {
  if (HomeworkSidebar.enabled() && !isDemo) {
    const original = snapshot;
    try { await HomeworkSidebar.verify(); }
    catch (error) { notice(error.message, "error"); return; }
    if (original !== snapshot) return;
  }
  addManualSource();
});
$("openQuestionSource").addEventListener("click", openQuestionSource);
$("cancelManualEdit").addEventListener("click", () => { resetManualForm(); HomeworkSidebar.saveReview(); });
$("manualQuestion").addEventListener("change", () => { $("manualComplete").checked = false; updateManualAction(); HomeworkSidebar.saveReview(); });
$("manualKind").addEventListener("change", () => { updateManualAction(); HomeworkSidebar.saveReview(); });
$("manualCode").addEventListener("input", () => { $("manualComplete").checked = false; HomeworkSidebar.saveReview(); });
for (const id of ["manualLanguage", "manualComplete"]) $(id).addEventListener("change", HomeworkSidebar.saveReview);
$("stopAuto").addEventListener("click", () => HomeworkSidebar.enabled() ? HomeworkSidebar.perform("stop") : stopAuto());
$("demo").addEventListener("click", () => { $("mode").value = "auto"; showSnapshot(demoSnapshot(), true); });
$("demoDetail").addEventListener("click", () => { $("mode").value = "auto"; showSnapshot(detailDemoSnapshot(), true); });
$("mode").addEventListener("change", () => { if (snapshot) showSnapshot(snapshot, isDemo); });
$("table").addEventListener("change", () => chooseTable($("table").value));
$("nameColumn").addEventListener("change", () => { renderQuestions(); renderStudents(); updatePreview(); });
$("allRows").addEventListener("change", () => { selectedRows = new Set($("allRows").checked ? currentTable.rows.map(row => row.index) : []); renderStudents(); updatePreview(); });
for (const id of ["className", "lessonName", "scope", "studentName", "lessonTime", "submittedAt", "lessonDate"]) $(id).addEventListener("input", updatePreview);
$("confirmed").addEventListener("change", () => { $("downloadMd").disabled = $("downloadJson").disabled = !currentReport || !$("confirmed").checked; $("saveArchive").disabled = !currentReport || !$("confirmed").checked || isDemo; });
$("saveArchive").addEventListener("click", saveArchive);
$("openLibrary").addEventListener("click", openLibrary);
$("downloadMd").addEventListener("click", () => download("md"));
$("downloadJson").addEventListener("click", () => download("json"));
initialize();
