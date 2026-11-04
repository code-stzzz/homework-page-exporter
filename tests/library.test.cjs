const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {JSDOM} = require("jsdom");
const Archive = require("../homework-exporter/archive.js");
const folder = path.join(__dirname, "../homework-exporter");
const turn = () => new Promise(resolve => setImmediate(resolve));
function fixture() {
  const now = Date.now();
  let state = Archive.initial(now);
  for (const [id, className, lessonDate, studentName] of [["a", "A班", "2026-10-24", "示例甲"], ["b", "A班", "2026-10-24", "示例乙"], ["c", "B班", "2026-11-01", "示例丙"]]) {
    state = Archive.add(state, {mode: "detail", capturedAt: "2026-11-03T01:00:00Z", className, studentName, lessonName: "分支结构", bodyMarkdown: `题面与代码：${studentName}`}, {lessonDate}, now, id).state;
  }
  let output, downloads, deletes = 0;
  const dom = new JSDOM(fs.readFileSync(path.join(folder, "library.html"), "utf8"), {runScripts: "outside-only", url: "https://extension.test/library.html"});
  dom.window.Blob = Blob;
  dom.window.URL.createObjectURL = blob => {output = blob; return "blob:test";};
  dom.window.URL.revokeObjectURL = () => {};
  dom.window.chrome = {runtime: {sendMessage: async message => {
    if (message.action === "settings") state.autoCleanup = message.enabled;
    if (message.action === "delete") {deletes++; state.records = state.records.filter(record => !message.ids.includes(record.id));}
    return {ok: true, state: JSON.parse(JSON.stringify(state))};
  }}, downloads: {download: async args => { downloads = args; return 1; }}};
  for (const script of dom.window.document.querySelectorAll("script[src]")) dom.window.eval(fs.readFileSync(path.join(folder, script.getAttribute("src")), "utf8"));
  return {dom, getOutput: () => output, getDownloads: () => downloads, getDeletes: () => deletes};
}

test("档案页按日期班级分组，筛选导出仅包含当前班级的多名学生", async () => {
  const f = fixture(); await turn(); const doc = f.dom.window.document;
  assert.equal(doc.querySelectorAll(".record-group").length, 2);
  assert.equal(doc.querySelectorAll(".record-row").length, 3);
  doc.getElementById("classFilter").value = "A班";
  doc.getElementById("classFilter").dispatchEvent(new f.dom.window.Event("change"));
  assert.equal(doc.querySelectorAll(".record-row").length, 2);
  doc.getElementById("exportMd").click(); await turn();
  const content = await f.getOutput().text();
  assert.match(content, /示例甲/); assert.match(content, /示例乙/); assert.doesNotMatch(content, /示例丙/);
  assert.equal(f.getDownloads().saveAs, true);
  assert.equal(doc.getElementById("preview").value, content);
  f.dom.window.close();
});

test("手动删除必须经过页面确认，取消不删除；切换筛选会清空勾选", async () => {
  const f = fixture(); await turn(); const doc = f.dom.window.document;
  f.dom.window.confirm = () => false;
  doc.querySelector(".record-row input").click(); doc.getElementById("deleteSelected").click(); await turn();
  assert.equal(f.getDeletes(), 0);
  doc.getElementById("classFilter").value = "A班";
  doc.getElementById("classFilter").dispatchEvent(new f.dom.window.Event("change"));
  assert.equal(doc.getElementById("deleteSelected").disabled, true);
  f.dom.window.confirm = () => true;
  doc.querySelector(".record-row input").click(); doc.getElementById("deleteSelected").click(); await turn();
  assert.equal(f.getDeletes(), 1);
  assert.equal(doc.querySelectorAll(".record-row").length, 1);
  f.dom.window.close();
});

test("关闭定期清理设置会保持关闭状态并显示说明", async () => {
  const f = fixture(); await turn(); const doc = f.dom.window.document;
  assert.equal(doc.getElementById("autoCleanup").checked, true);
  doc.getElementById("autoCleanup").click(); await turn();
  assert.equal(doc.getElementById("autoCleanup").checked, false);
  assert.match(doc.getElementById("cleanupInfo").textContent, /自动清理已关闭/);
  f.dom.window.close();
});
