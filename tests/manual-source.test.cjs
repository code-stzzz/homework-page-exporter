const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {JSDOM} = require("jsdom");
const Archive = require("../homework-exporter/archive.js");
const Report = require("../homework-exporter/report.js");
const folder = path.join(__dirname, "../homework-exporter");
const turn = () => new Promise(resolve => setImmediate(resolve));
const copy = value => JSON.parse(JSON.stringify(value));
function snapshot() {
  return {pageTitle: "演示课次", source: "https://school.example/detail", capturedAt: "2026-11-11T02:00:00Z", warnings: [], tables: [], detail: {detected: true, metadata: {studentName: "示例学生", className: "演示班", lessonName: "循环", lessonTime: "2026-11-10 15:30"}, summary: {}, warnings: [], attempts: [], bodyMarkdown: "演示题面与参考答案。", questions: [5, 6].map(number => ({number, title: `强化训练${number}`, type: "编程题", requirement: "必做", codeBlocks: []})), sourceCodeBlocks: []}};
}
function popup(chrome, hash = "") {
  const dom = new JSDOM(fs.readFileSync(path.join(folder, "popup.html"), "utf8"), {runScripts: "outside-only", url: "https://extension.test/popup.html" + hash});
  dom.window.chrome = chrome;
  for (const script of dom.window.document.querySelectorAll("script[src]")) dom.window.eval(fs.readFileSync(path.join(folder, script.getAttribute("src")), "utf8"));
  return dom;
}
function workspace(snapshotValue = snapshot(), extra = {}) {
  let saved;
  const context = {sourceTabId: 42, sourceUrl: "https://school.example/detail?homeworkId=42", snapshot: snapshotValue, values: {className: "教师核对的班", lessonDate: "2026-11-10"}};
  const chrome = {storage: {session: {get: async () => ({fixture: copy(context)}), remove: async () => {}}}, runtime: {sendMessage: async message => {saved = copy(message);return {ok: true};}}, ...extra};
  return {dom: popup(chrome, "#manual=fixture"), saved: () => saved};
}
function fill(dom, number, code) {
  const doc = dom.window.document;
  doc.getElementById("manualQuestion").value = String(number);
  doc.getElementById("manualQuestion").dispatchEvent(new dom.window.Event("change"));
  doc.getElementById("manualCode").value = code;
  doc.getElementById("manualCode").dispatchEvent(new dom.window.Event("input"));
}

test("独立窗口切换焦点不丢采集，逐题粘贴保持缩进和反引号，MD与归档汇总均含两题", async () => {
  const work = workspace(); const dom = work.dom; await turn(); const doc = dom.window.document;
  assert.ok(doc.body.classList.contains("manual-workbench"));
  assert.equal(doc.getElementById("className").value, "教师核对的班");
  const first = '\n#include <iostream>\nint main() {\n\t  // ``` fence\n  return 0;\n}\n';
  fill(dom, 5, first);
  dom.window.dispatchEvent(new dom.window.Event("blur"));
  assert.equal(doc.getElementById("manualCode").value, first);
  doc.getElementById("manualComplete").click(); doc.getElementById("addManualSource").click();
  fill(dom, 6, "int answer_6 = 6;\n"); doc.getElementById("addManualSource").click();
  const md = doc.getElementById("markdown").value;
  assert.ok(md.includes(first)); assert.match(md, /int answer_6 = 6;/);
  assert.match(md, /老师已核对所粘贴代码完整/); assert.match(md, /老师手动粘贴，尚未确认完整/);
  assert.equal(doc.getElementById("downloadMd").disabled, true);
  doc.getElementById("confirmed").click(); doc.getElementById("saveArchive").click(); await turn();
  const report = work.saved().report;
  assert.equal(report.sourceCodeBlocks[0].text, first); assert.equal(report.sourceCodeBlocks[0].manual, true);
  assert.deepEqual(report.sourceCodeBlocks.map(block => block.questionNumber), [5, 6]);
  const archived = Archive.add(Archive.load(), report, {lessonDate: "2026-11-10", className: report.className}, Date.now(), "manual-test").state;
  assert.match(Archive.markdown(archived.records, Report.markdown, Date.now()), /int answer_6 = 6;/);
  dom.window.close();
});

test("空题号与空代码不能添加，完整性必须主动勾选，换学生不会沿用未添加代码", async () => {
  const {dom} = workspace(); await turn(); const doc = dom.window.document;
  doc.getElementById("addManualSource").click(); assert.match(doc.getElementById("manualStatus").textContent, /请选择/);
  fill(dom, 5, "  \n"); doc.getElementById("addManualSource").click(); assert.match(doc.getElementById("manualStatus").textContent, /先粘贴/);
  assert.equal(doc.querySelectorAll("#sourceCodeList section").length, 0);
  doc.getElementById("manualComplete").click(); fill(dom, 5, "int pasted = 1;");
  assert.equal(doc.getElementById("manualComplete").checked, false);
  // A new snapshot (even a demonstration) must clear the uncommitted previous student's code.
  doc.getElementById("demoDetail").click(); assert.equal(doc.getElementById("manualCode").value, "");
  dom.window.close();
});

test("替换同题学生代码时保留参考答案，编辑与移除均使旧的导出确认失效", async () => {
  const value = snapshot(); value.detail.sourceCodeBlocks = [
    {text: "int partial = 0;", sourceKind: "student", questionNumber: 5, complete: false},
    {text: "int reference = 42;", sourceKind: "reference", questionNumber: 5, complete: true}
  ];
  const {dom} = workspace(value); await turn(); const doc = dom.window.document;
  fill(dom, 5, "int replaced = 5;");
  assert.match(doc.getElementById("addManualSource").textContent, /替换/);
  doc.getElementById("addManualSource").click();
  assert.doesNotMatch(doc.getElementById("markdown").value, /int partial/);
  assert.match(doc.getElementById("markdown").value, /int reference = 42/);
  assert.equal(doc.querySelectorAll("#sourceCodeList section").length, 2);
  const cards = doc.querySelectorAll("#sourceCodeList section");
  cards[1].querySelector("button").click();
  assert.equal(doc.getElementById("manualCode").value, "int replaced = 5;");
  doc.getElementById("manualCode").value = "int edited = 5;"; doc.getElementById("addManualSource").click();
  doc.getElementById("confirmed").click();
  doc.querySelectorAll("#sourceCodeList section")[1].querySelectorAll("button")[1].click();
  assert.doesNotMatch(doc.getElementById("markdown").value, /int edited/);
  assert.match(doc.getElementById("markdown").value, /int reference/);
  assert.equal(doc.getElementById("confirmed").checked, false);
  dom.window.close();
});

test("手动窗口用绑定的原作业标签打开所选题，页面切换后不触发其他学生入口", async () => {
  let navigated = false, executions = 0, argsValue;
  const {dom} = workspace(snapshot(), {tabs: {get: async id => {assert.equal(id, 42);return {id, windowId: 9, url: "https://school.example/detail?homeworkId=" + (navigated ? 99 : 42)};}, update: async () => {}}, windows: {update: async () => {}}, scripting: {executeScript: async args => {executions++; if (args.args) argsValue = args.args[0];return [{result: {questionNumber: 6}}];}}});
  await turn(); const doc = dom.window.document; fill(dom, 6, "");
  doc.getElementById("openQuestionSource").click(); await turn();
  assert.equal(executions, 2); assert.equal(argsValue.questionNumber, 6); assert.equal(argsValue.metadata.studentName, "示例学生");
  assert.match(doc.getElementById("manualStatus").textContent, /已打开第6题/);
  navigated = true; doc.getElementById("openQuestionSource").click(); await turn();
  assert.equal(executions, 2); assert.match(doc.getElementById("manualStatus").textContent, /已关闭或切换/);
  dom.window.close();
});

test("工具栏按钮把当前采集与核对信息交给独立窗口，不把学生数据写进URL", async () => {
  let handoff, created;
  const chrome = {tabs: {query: async () => [{id: 42, url: "https://school.example/detail?homeworkId=42"}]}, scripting: {executeScript: async args => args.files ? [] : [{result: snapshot()}]}, runtime: {getURL: name => "https://extension.test/" + name}, storage: {session: {set: async data => {handoff = copy(data);}}}, windows: {create: async options => {created = options;}}};
  const dom = popup(chrome); const doc = dom.window.document;
  doc.getElementById("openManual").click(); await turn();
  assert.equal(created.type, "popup"); assert.match(created.url, /popup.html#manual=manualSource-/);
  assert.doesNotMatch(created.url, /示例学生|homeworkId/);
  const data = Object.values(handoff)[0]; assert.equal(data.sourceTabId, 42); assert.equal(data.snapshot.detail.metadata.studentName, "示例学生");
  dom.window.close();
});

test("手动补充保留自动读取失败记录，页面或导出文件里的代码内容不作为HTML执行", async () => {
  const value = snapshot(); value.detail.sourceCollection = {total: 2, discovered: 2, success: 0, partial: 0, message: "读取失败", items: [{questionTitle: "强化训练5", status: "failed", reason: "编辑器文本不可读"}]};
  const {dom} = workspace(value); await turn(); const doc = dom.window.document;
  const code = '<script>alert("student code")</script>\nint fallback = 5;';
  fill(dom, 5, code); doc.getElementById("addManualSource").click();
  assert.match(doc.getElementById("markdown").value, /读取失败/);
  assert.match(doc.getElementById("markdown").value, /手动补充的代码见后文/);
  assert.ok(doc.getElementById("markdown").value.includes(code));
  assert.equal(doc.querySelectorAll("#sourceCodeList script").length, 0);
  dom.window.close();
});
