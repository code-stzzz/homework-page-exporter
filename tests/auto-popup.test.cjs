const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {JSDOM} = require("jsdom");
const root = path.join(__dirname, "../homework-exporter");
const turn = () => new Promise(resolve => setImmediate(resolve));
function result(status = "complete") {
  const snapshot = {pageTitle: "作业详情", source: "https://school.example/detail", capturedAt: "2026-11-06T01:00:00Z", tables: [], warnings: [], detail: {detected: true, metadata: {className: "A班", studentName: "示例学生"}, summary: {}, attempts: [], warnings: [], bodyMarkdown: "作业正文", questions: [{number: 5, title: "强化训练5", type: "编程题", requirement: "必做", codeBlocks: [], initialResult: "unknown", latestResult: "unknown"}], sourceCodeBlocks: [{text: "int student_answer = 5;", language: "cpp", sourceKind: "student", questionNumber: 5, questionTitle: "强化训练5", association: "按源码入口采集", dialogTitle: "源码", method: "页面文本", complete: true}], sourceCollection: {status, message: "自动读取完成", total: 1, discovered: 1, success: 1, partial: 0, items: [{questionNumber: 5, questionTitle: "强化训练5", status: "success", reason: "已读取"}]}}};
  return {id: "job", running: false, status, message: status === "stopped" ? "已停止，保留读取结果" : "自动读取完成", processed: 1, total: 1, discovered: 1, collected: 1, items: snapshot.detail.sourceCollection.items, snapshot};
}
function popup(chrome) {
  const dom = new JSDOM(fs.readFileSync(path.join(root, "popup.html"), "utf8"), {runScripts: "outside-only", url: "https://extension.test/popup.html"});
  dom.window.chrome = chrome;
  for (const script of dom.window.document.querySelectorAll("script[src]")) dom.window.eval(fs.readFileSync(path.join(root, script.getAttribute("src")), "utf8"));
  return dom;
}

test("点击一次自动按钮，在页面主环境启动逐题采集，完成后源码进入预览", async () => {
  let injected;
  const dom = popup({tabs: {query: async () => [{id: 1, url: "https://school.example/detail"}]}, scripting: {executeScript: async args => {assert.equal(args.world, "MAIN"); if (args.files) {injected = args.files; return [];} return [{result: result()}];}}});
  const doc = dom.window.document; doc.getElementById("autoSource").click(); await turn();
  assert.deepEqual(Array.from(injected), ["detail-extractor.js", "editor-reader.js", "extractor.js", "auto-source.js"]);
  assert.equal(doc.getElementById("autoProgress").hidden, false);
  assert.equal(doc.getElementById("autoSource").disabled, false);
  assert.match(doc.getElementById("markdown").value, /int student_answer = 5;/);
  assert.match(doc.getElementById("markdown").value, /自动源码读取结果/);
  assert.equal(doc.getElementById("downloadMd").disabled, true);
  doc.getElementById("confirmed").click(); assert.equal(doc.getElementById("downloadMd").disabled, false);
  dom.window.close();
});

test("重新打开插件可恢复同页自动采集的最终结果", async () => {
  const dom = popup({runtime: {id: "test"}, tabs: {query: async () => [{id: 1, url: "https://school.example/detail"}]}, scripting: {executeScript: async () => [{result: result()}]}});
  await turn(); const doc = dom.window.document;
  assert.equal(doc.getElementById("autoProgress").hidden, false);
  assert.match(doc.getElementById("markdown").value, /student_answer/);
  assert.equal(doc.getElementById("stopAuto").disabled, true);
  dom.window.close();
});

test("运行中提供停止按钮，停止后恢复已取得的源码并允许核对导出", async () => {
  let stopped = false;
  const running = {...result(), running: true, status: "running", snapshot: null, message: "正在读取下一题"};
  const dom = popup({tabs: {query: async () => [{id: 1, url: "https://school.example/detail"}]}, scripting: {executeScript: async args => {
    if (args.files) return [];
    if (args.func.toString().includes(".stop(")) {stopped = true;return [{result: running}];}
    if (args.func.toString().includes(".status(")) return [{result: result("stopped")}];
    return [{result: running}];
  }}});
  const doc = dom.window.document;
  doc.getElementById("autoSource").click(); await turn();
  assert.equal(doc.getElementById("scan").disabled, true); assert.equal(doc.getElementById("stopAuto").disabled, false);
  doc.getElementById("stopAuto").click(); await turn();
  assert.equal(stopped, true);
  await new Promise(resolve => dom.window.setTimeout(resolve, 700));
  assert.equal(doc.getElementById("scan").disabled, false);
  assert.match(doc.getElementById("markdown").value, /student_answer/);
  dom.window.close();
});

test("失败位置直接提供手动补充本题，注册后台自动弹窗并允许重新打开", async () => {
  const paused = result("needs-manual"); paused.pendingManual = {itemId: "0", questionNumber: 5, questionTitle: "强化训练5", reason: "未读取"};
  paused.items[0] = {...paused.items[0], itemId: "0", status: "failed"};
  const messages = [];
  const dom = popup({runtime: {sendMessage: async message => {messages.push(message);return {ok: true};}}, tabs: {query: async () => [{id: 1, url: "https://school.example/detail"}]}, scripting: {executeScript: async args => args.files ? [] : [{result: paused}]}});
  const doc = dom.window.document; doc.getElementById("autoSource").click(); await turn();
  const button = doc.querySelector("#autoItems button"); assert.equal(button.textContent, "手动补充本题");
  assert.equal(messages[0].type, "homework-source-recovery"); assert.equal(messages[0].action, "watch");
  button.click(); await turn(); assert.equal(messages[1].action, "open"); assert.equal(messages[1].jobId, "job");
  dom.window.close();
});

test("扩展更新后可接上旧版已暂停的任务，补齐当前题窗口信息而不重新开始采集", async () => {
  const old = result("needs-manual"); let injected = false, registered = false;
  const upgraded = {...old, pendingManual: {itemId: "0", questionNumber: 5, questionTitle: "强化训练5"}, items: [{...old.items[0], itemId: "0", status: "failed"}]};
  const dom = popup({runtime: {id: "test", sendMessage: async () => {registered = true;return {ok: true};}}, tabs: {query: async () => [{id: 1, url: "https://school.example/detail"}]}, scripting: {executeScript: async args => {if (args.files) {assert.equal(args.files[0], "auto-source.js");injected = true;return [];}return [{result: injected ? upgraded : old}];}}});
  await turn(); assert.equal(injected, true); assert.equal(registered, true);
  assert.equal(dom.window.document.querySelector("#autoItems button").textContent, "手动补充本题");
  dom.window.close();
});
