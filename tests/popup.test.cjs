const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {JSDOM} = require("jsdom");
const folder = path.join(__dirname, "../homework-exporter");

function popup(chrome) {
  const dom = new JSDOM(fs.readFileSync(path.join(folder, "popup.html"), "utf8"), {runScripts: "outside-only", url: "https://extension.test/"});
  dom.window.chrome = chrome;
  for (const script of dom.window.document.querySelectorAll("script[src]")) dom.window.eval(fs.readFileSync(path.join(folder, script.getAttribute("src")), "utf8"));
  return dom;
}
const turn = () => new Promise(resolve => setImmediate(resolve));

test("演示、核对门槛、列选择与导出预览联动", () => {
  const dom = popup();
  const doc = dom.window.document;
  doc.getElementById("demo").click();
  assert.equal(doc.getElementById("demoBanner").hidden, false);
  assert.match(doc.getElementById("markdown").value, /示例学生甲 \| 4 \| 3 \| 2 \| 1 \| 1 \| 1 \| 0/);
  assert.match(doc.getElementById("markdown").value, /示例学生乙 \| 待核对 \| ≥3/);
  assert.equal(doc.getElementById("downloadMd").disabled, true);
  doc.getElementById("confirmed").click();
  assert.equal(doc.getElementById("downloadMd").disabled, false);
  doc.querySelector("#questions input").click();
  assert.equal(doc.getElementById("downloadMd").disabled, true);
  doc.getElementById("allRows").click();
  assert.match(doc.getElementById("warnings").textContent, /至少保留/);
  dom.window.close();
});

test("浏览器页面提取链路成功后可生成真实采集预览，页面内容作为纯文本显示", async () => {
  const snapshot = {pageTitle: "<img src=x onerror=alert(1)>", source: "https://school.example/homework", capturedAt: "2026-10-28T01:00:00Z", warnings: [], tables: [{label: "课后作业", nameIndex: 0, suggestedQuestions: [1], columns: [{index: 0, title: "学生"}, {index: 1, title: "题目"}], rows: [{index: 0, cells: [{text: "测试学生"}, {text: "已通过", status: "passed"}]}], warnings: []}]};
  let calls = 0;
  const chrome = {tabs: {query: async () => [{id: 10, url: "https://school.example/homework"}]}, scripting: {executeScript: async args => { calls++; assert.equal(args.target.tabId, 10); return args.files ? [] : [{result: snapshot}]; }}};
  const dom = popup(chrome); const doc = dom.window.document;
  doc.getElementById("scan").click(); await turn();
  assert.equal(calls, 3);
  assert.equal(doc.getElementById("demoBanner").hidden, true);
  assert.equal(doc.querySelector("#source img"), null);
  assert.match(doc.getElementById("markdown").value, /测试学生/);
  dom.window.close();
});

test("受限页面与提取失败会清空旧演示，不能误导出旧数据", async () => {
  const dom = popup({tabs: {query: async () => [{id: 1, url: "edge://extensions/"}]}, scripting: {}});
  const doc = dom.window.document;
  doc.getElementById("demo").click(); doc.getElementById("confirmed").click();
  doc.getElementById("scan").click(); await turn();
  assert.equal(doc.getElementById("workspace").hidden, true);
  assert.equal(doc.getElementById("downloadMd").disabled, true);
  assert.match(doc.getElementById("notice").textContent, /已登录的作业网站/);
  dom.window.close();
});

test("核对后 Markdown 和 JSON 通过浏览器下载 API 保存，文件正文与预览一致", async () => {
  let downloadArgs;
  let output;
  const dom = popup({downloads: {download: async args => { downloadArgs = args; return 42; }}});
  const doc = dom.window.document;
  dom.window.Blob = Blob;
  dom.window.URL.createObjectURL = blob => { output = blob; return "blob:test"; };
  dom.window.URL.revokeObjectURL = () => {};
  doc.getElementById("demo").click(); doc.getElementById("confirmed").click();
  doc.getElementById("downloadMd").click(); await turn();
  assert.equal(downloadArgs.saveAs, true);
  assert.match(downloadArgs.filename, /\.md$/);
  assert.equal(await output.text(), doc.getElementById("markdown").value);
  doc.getElementById("downloadJson").click(); await turn();
  assert.match(downloadArgs.filename, /\.json$/);
  assert.equal(JSON.parse(await output.text()).students.length, 2);
  assert.match(doc.getElementById("notice").textContent, /交给浏览器保存/);
  dom.window.close();
});

test("详情演示自动切换模式，无表格也能预览导出，补填后重新要求核对", () => {
  const dom = popup(); const doc = dom.window.document;
  doc.getElementById("demoDetail").click();
  assert.equal(doc.getElementById("detailPanel").hidden, false);
  assert.equal(doc.getElementById("tablePanel").hidden, true);
  assert.match(doc.getElementById("studentName").value, /示例学生/);
  assert.equal(doc.querySelectorAll("#detailQuestions li").length, 2);
  assert.match(doc.getElementById("markdown").value, /# 学生作业详情采集/);
  assert.match(doc.getElementById("markdown").value, /```cpp\nif \(n % 2 != 0 && n > 10\)/);
  doc.getElementById("confirmed").click();
  assert.equal(doc.getElementById("downloadMd").disabled, false);
  doc.getElementById("studentName").value = "更正后的学生";
  doc.getElementById("studentName").dispatchEvent(new dom.window.Event("input"));
  assert.match(doc.getElementById("markdown").value, /更正后的学生/);
  assert.equal(doc.getElementById("downloadMd").disabled, true);
  doc.getElementById("demo").click();
  assert.equal(doc.getElementById("detailPanel").hidden, true);
  assert.equal(doc.getElementById("tablePanel").hidden, false);
  dom.window.close();
});

test("自动识别没有表格的正文，读取脚本包括详情提取器", async () => {
  let files;
  const snapshot = {pageTitle: "作业详情", source: "https://school.example/detail", capturedAt: "2026-10-28T01:00:00Z", tables: [], warnings: [], detail: {detected: false, metadata: {}, summary: {}, questions: [], attempts: [], warnings: ["未识别逐题边界，保存正文"], bodyMarkdown: "当前学生的完整已加载正文。"}};
  const dom = popup({tabs: {query: async () => [{id: 10, url: "https://school.example/detail"}]}, scripting: {executeScript: async args => { if (args.files) { files = args.files; return []; } return [{result: snapshot}]; }}});
  const doc = dom.window.document;
  doc.getElementById("scan").click(); await turn();
  assert.deepEqual(Array.from(files), ["detail-extractor.js", "extractor.js"]);
  assert.equal(doc.getElementById("workspace").hidden, false);
  assert.equal(doc.getElementById("detailPanel").hidden, false);
  assert.match(doc.getElementById("markdown").value, /完整已加载正文/);
  dom.window.close();
});

test("登录页面不采集，提示先正常登录并打开作业详情", async () => {
  let invoked = false;
  const dom = popup({tabs: {query: async () => [{id: 10, url: "https://new-teacher-vip.xiaomawang.com/user/login"}]}, scripting: {executeScript: async () => { invoked = true; }}});
  dom.window.document.getElementById("scan").click(); await turn();
  assert.equal(invoked, false);
  assert.match(dom.window.document.getElementById("notice").textContent, /当前是登录页面/);
  dom.window.close();
});

test("已核对的真实采集可按指定日期班级保存，演示数据不归档", async () => {
  const snapshot = {pageTitle: "作业详情", source: "https://school.example/detail", capturedAt: "2026-11-03T01:00:00Z", tables: [], warnings: [], detail: {detected: true, metadata: {studentName: "示例学生", className: "A班", lessonTime: "2026-10-24 15:30"}, summary: {}, questions: [], attempts: [], warnings: [], bodyMarkdown: "实际网页正文"}};
  let saved;
  const dom = popup({tabs: {query: async () => [{id: 10, url: snapshot.source}]}, scripting: {executeScript: async args => args.files ? [] : [{result: snapshot}]}, runtime: {sendMessage: async message => {saved = message; return {ok: true, duplicate: false};}}});
  const doc = dom.window.document;
  doc.getElementById("scan").click(); await turn();
  assert.equal(doc.getElementById("lessonDate").value, "2026-10-24");
  assert.equal(doc.getElementById("saveArchive").disabled, true);
  doc.getElementById("confirmed").click(); doc.getElementById("saveArchive").click(); await turn();
  assert.equal(saved.action, "save"); assert.equal(saved.classification.className, "A班");
  assert.equal(saved.classification.lessonDate, "2026-10-24");
  assert.match(doc.getElementById("archiveStatus").textContent, /已保存到本地/);
  saved = null;
  doc.getElementById("lessonDate").value = "";
  doc.getElementById("lessonDate").dispatchEvent(new dom.window.Event("input"));
  doc.getElementById("confirmed").click(); doc.getElementById("saveArchive").click(); await turn();
  assert.equal(saved, null); assert.match(doc.getElementById("notice").textContent, /有效的作业／上课日期/);
  doc.getElementById("demoDetail").click(); doc.getElementById("confirmed").click();
  assert.equal(doc.getElementById("saveArchive").disabled, true);
  dom.window.close();
});

test("档案后台仅增加本地存储和定时权限，不声明全站、cookie或自动页面采集", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(folder, "manifest.json"), "utf8"));
  assert.deepEqual(manifest.permissions, ["activeTab", "scripting", "downloads", "storage", "alarms", "sidePanel"]);
  assert.deepEqual(manifest.optional_host_permissions, ["https://new-teacher-vip.xiaomawang.com/*"]);
  assert.equal(manifest.side_panel.default_path, "popup.html");
  assert.equal(manifest.action.default_popup, undefined);
  assert.equal(manifest.host_permissions, undefined);
  assert.deepEqual(manifest.background, {service_worker: "background.js"});
  assert.equal(manifest.content_scripts, undefined);
  for (const file of ["popup.js", "report.js", "extractor.js", "detail-extractor.js", "editor-reader.js", "auto-source.js", "archive.js", "background.js", "library.js"]) {
    const content = fs.readFileSync(path.join(folder, file), "utf8");
    assert.doesNotMatch(content, /\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|chrome\.cookies|localStorage|sessionStorage/);
  }
});

test("源码文本传入隔离提取器，老师可核对源码题目与来源后导出", async () => {
  const source = '#include <iostream>\nint main() {\n    int total = 1;\n}';
  const snapshot = {pageTitle: "作业详情", source: "https://school.example/detail", capturedAt: "2026-11-06T01:00:00Z", tables: [], warnings: [], detail: {detected: true, metadata: {}, summary: {}, attempts: [], warnings: [], bodyMarkdown: "参考解析", questions: [{number: 5, title: "强化训练5", type: "编程题", requirement: "必做", codeBlocks: [], initialResult: "unknown", latestResult: "unknown"}], sourceCodeBlocks: [{text: source, language: "cpp", sourceKind: "student", dialogTitle: "查看源码", method: "编辑器完整值", complete: true, questionNumber: null}]}};
  let passedModels;
  const dom = popup({tabs: {query: async () => [{id: 1, url: snapshot.source}]}, scripting: {executeScript: async args => {
    if (args.files) return [];
    if (args.world === "MAIN") return [{result: [{path: "editor", text: source, complete: true}]}];
    passedModels = args.args[0].editors; return [{result: snapshot}];
  }}});
  const doc = dom.window.document;
  doc.getElementById("scan").click(); await turn();
  assert.equal(passedModels[0].text, source);
  assert.equal(doc.getElementById("sourceCodePanel").hidden, false);
  assert.match(doc.getElementById("markdown").value, /题目未确认/);
  doc.getElementById("confirmed").click();
  const selector = doc.querySelector('#sourceCodeList select[aria-label="代码1所属题目"]');
  selector.value = "5"; selector.dispatchEvent(new dom.window.Event("change"));
  assert.equal(doc.getElementById("downloadMd").disabled, true);
  assert.match(doc.getElementById("markdown").value, /第 5 题.*学生提交源码/);
  assert.ok(doc.getElementById("markdown").value.includes("```cpp\n" + source + "\n```"));
  const kind = doc.querySelector('#sourceCodeList select[aria-label="代码1来源"]');
  kind.value = "reference"; kind.dispatchEvent(new dom.window.Event("change"));
  assert.match(doc.getElementById("markdown").value, /第 5 题.*答案解析／参考代码/);
  dom.window.close();
});

test("页面不允许完整编辑器读取时仍导出DOM正文，并传递回退标记", async () => {
  let fallback;
  const snapshot = {pageTitle: "作业", source: "https://school.example/detail", capturedAt: "2026-11-06T01:00:00Z", tables: [], warnings: [], detail: {detected: true, metadata: {}, summary: {}, attempts: [], questions: [], sourceCodeBlocks: [], warnings: [], bodyMarkdown: "已加载正文"}};
  const dom = popup({tabs: {query: async () => [{id: 1, url: snapshot.source}]}, scripting: {executeScript: async args => {
    if (args.files) return [];
    if (args.world === "MAIN") throw new Error("page world unavailable");
    fallback = args.args[0].editorReadFailed; return [{result: snapshot}];
  }}});
  const doc = dom.window.document; doc.getElementById("scan").click(); await turn();
  assert.equal(fallback, true);
  assert.match(doc.getElementById("markdown").value, /已加载正文/);
  dom.window.close();
});
