"use strict";
const $ = id => document.getElementById(id);
let state = null;
let selected = new Set();
let working = false;
function node(tag, content, className) { const result = document.createElement(tag); if (content !== undefined) result.textContent = content; if (className) result.className = className; return result; }
function status(message, error = false) { $("status").textContent = message; $("status").dataset.error = String(error); }
function time(value) { return new Date(value).toLocaleString("zh-CN", {timeZone: "Asia/Shanghai", hour12: false}); }
function records() { return HomeworkArchive.filter(state?.records || [], {className: $("classFilter").value, from: $("from").value, to: $("to").value}); }
async function request(action, extra = {}) {
  if (!globalThis.chrome?.runtime?.sendMessage) throw new Error("请从 Edge 插件的“采集档案”按钮打开此页。");
  const result = await chrome.runtime.sendMessage({type: "homework-archive", action, ...extra});
  if (!result?.ok) throw new Error(result?.error || "档案没有返回处理结果。");
  state = result.state; return result;
}
function renderClasses() {
  const previous = $("classFilter").value;
  $("classFilter").replaceChildren(); const all = node("option", "全部班级"); all.value = ""; $("classFilter").append(all);
  for (const name of [...new Set(state.records.map(record => record.className))].sort((a, b) => a.localeCompare(b, "zh-CN"))) { const option = node("option", name); option.value = name; $("classFilter").append(option); }
  $("classFilter").value = [...$("classFilter").options].some(option => option.value === previous) ? previous : "";
}
function render() {
  if (!state) return;
  const rows = records();
  $("total").textContent = `当前 ${rows.length} 份采集 / 全部 ${state.records.length} 份`;
  $("records").replaceChildren();
  if (!rows.length) $("records").append(node("p", "当前范围还没有档案。请在插件中核对后点击“保存到采集档案”，或导入以前的文件。", "empty"));
  for (const group of HomeworkArchive.groups(rows)) {
    const section = node("section", undefined, "record-group"); section.append(node("h3", `${group.lessonDate} · ${group.className} · ${group.records.length} 份`));
    for (const record of group.records) {
      const row = node("div", undefined, "record-row"); const check = node("input"); check.type = "checkbox"; check.checked = selected.has(record.id); check.setAttribute("aria-label", `选择 ${record.studentName || record.lessonName}`);
      check.addEventListener("change", () => { if (check.checked) selected.add(record.id); else selected.delete(record.id); $("deleteSelected").disabled = !selected.size || working; });
      const body = node("div", undefined, "record-body");
      body.append(node("strong", `${record.lessonName} · ${record.studentName || (record.mode === "table" ? "班级表格" : "页面记录")}`));
      body.append(node("p", `采集：${time(record.capturedAt)}　保存：${time(record.savedAt)}${record.mode === "table" ? `　表格保留 ${record.report.students.length} 名学生` : ""}`));
      if (record.report.scope) body.append(node("p", `范围：${record.report.scope}`));
      const preview = node("button", "查看记录"); preview.addEventListener("click", () => { $("preview").value = HomeworkReport.markdown(record.report); $("previewBox").hidden = false; $("previewBox").open = true; });
      row.append(check, body, preview); section.append(row);
    }
    $("records").append(section);
  }
  const expired = state.records.filter(record => HomeworkArchive.expired(record, Date.now())).length;
  $("autoCleanup").checked = state.autoCleanup;
  $("cleanupInfo").textContent = `上次检查：${time(state.lastCleanupAt)}；上次删除 ${state.lastRemoved || 0} 份。${state.autoCleanup ? "下次计划：" + time(state.lastCleanupAt + HomeworkArchive.PERIOD) + "。" : "自动清理已关闭。"}当前保存满30天：${expired} 份。`;
  $("cleanupNow").disabled = !expired || working;
  $("deleteSelected").disabled = !selected.size || working;
  $("exportMd").disabled = $("exportJson").disabled = !rows.length || working;
}
async function work(task) {
  if (working) return;
  working = true;
  for (const id of ["refresh", "importButton", "autoCleanup", "exportMd", "exportJson", "cleanupNow", "deleteSelected"]) $(id).disabled = true;
  try { await task(); }
  catch (error) { status(error.message || String(error), true); }
  finally {
    working = false;
    for (const id of ["refresh", "importButton", "autoCleanup"]) $(id).disabled = false;
    render();
  }
}
async function refresh() { await work(async () => { await request("list"); selected.clear(); renderClasses(); status("已读取本地采集档案。可按日期、班级筛选，再导出汇总。"); }); }
async function download(kind) {
  const rows = records(); const now = Date.now();
  const content = kind === "md" ? HomeworkArchive.markdown(rows, HomeworkReport.markdown, now) : JSON.stringify(HomeworkArchive.backup(rows, now), null, 2) + "\n";
  if (!rows.length) throw new Error("当前范围没有记录。");
  $("preview").value = kind === "md" ? content : HomeworkArchive.markdown(rows, HomeworkReport.markdown, now);
  $("previewBox").hidden = false; $("previewBox").open = true;
  const url = URL.createObjectURL(new Blob([content], {type: kind === "md" ? "text/markdown;charset=utf-8" : "application/json;charset=utf-8"}));
  const className = ($("classFilter").value || "全部班级").replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").slice(0, 80);
  try { await chrome.downloads.download({url, filename: `${HomeworkArchive.dateOf(now)}-${className}-作业采集汇总.${kind}`, saveAs: true}); status(`已将当前筛选的 ${rows.length} 份采集交给浏览器保存。`); }
  finally { setTimeout(() => URL.revokeObjectURL(url), 60000); }
}
$("refresh").addEventListener("click", refresh);
for (const id of ["classFilter", "from", "to"]) $(id).addEventListener("change", () => { selected.clear(); $("previewBox").hidden = true; render(); });
$("resetFilter").addEventListener("click", () => { $("classFilter").value = $("from").value = $("to").value = ""; selected.clear(); $("previewBox").hidden = true; render(); });
$("exportMd").addEventListener("click", () => work(() => download("md")));
$("exportJson").addEventListener("click", () => work(() => download("json")));
$("importButton").addEventListener("click", () => work(async () => {
  const chosen = [...$("importFiles").files];
  if (!chosen.length) throw new Error("请先选择 Markdown 或 JSON 文件。");
  if (chosen.reduce((sum, file) => sum + file.size, 0) > 8 * 1024 * 1024) throw new Error("本批文件超过8 MB，请分批导入。");
  const files = await Promise.all(chosen.map(async file => ({name: file.name, content: await file.text()})));
  const result = await request("import", {files, overrides: {className: $("importClass").value, lessonDate: $("importDate").value}});
  selected.clear(); renderClasses(); $("importFiles").value = "";
  status(`导入完成：新增 ${result.added} 份，相同采集跳过 ${result.duplicates} 份。`);
}));
$("autoCleanup").addEventListener("change", () => { const enabled = $("autoCleanup").checked; work(async () => { await request("settings", {enabled}); status(enabled ? "已开启每30天清理；从现在开始安排下次检查。" : "已关闭自动清理。仍可手动清理过期记录。"); }); });
$("cleanupNow").addEventListener("click", () => {
  const count = state.records.filter(record => HomeworkArchive.expired(record, Date.now())).length;
  if (count && window.confirm(`将删除插件内保存已满30天的 ${count} 份采集记录，无法在插件中撤销。已下载文件不受影响。确定清理？`)) work(async () => { const result = await request("cleanup"); selected.clear(); renderClasses(); status(`已清理 ${result.removed} 份过期记录。`); });
});
$("deleteSelected").addEventListener("click", () => {
  if (selected.size && window.confirm(`将删除勾选的 ${selected.size} 份插件内记录，无法在插件中撤销。需要保留时请先导出JSON备份。确定删除？`)) work(async () => { await request("delete", {ids: [...selected]}); selected.clear(); renderClasses(); status("已删除勾选的插件内记录。"); });
});
// Keep an open archive tab in sync when the background cleaner or another tab writes.
globalThis.chrome?.storage?.onChanged?.addListener((changes, area) => {
  const changed = changes[HomeworkArchive.KEY]?.newValue;
  if (area !== "local" || !changed || changed.version !== 1) return;
  state = changed;
  const ids = new Set(state.records.map(record => record.id));
  selected = new Set([...selected].filter(id => ids.has(id)));
  $("previewBox").hidden = true;
  renderClasses(); render();
});
refresh();
