const test = require("node:test");
const assert = require("node:assert/strict");
const {JSDOM} = require("jsdom");
const Details = require("../homework-exporter/detail-extractor.js");
const Editors = require("../homework-exporter/editor-reader.js");
const Report = require("../homework-exporter/report.js");
const Archive = require("../homework-exporter/archive.js");
const source = '#include <iostream>\nusing namespace std;\nint main() {\n    int n, total = 0;\n    cin >> n;\n    for (int i = 1; i <= n; ++i) {\n        total += i;\n    }\n    cout << total << endl;\n    return 0;\n}';
const html = text => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const base = `<main class="app-main"><h1>第14课-循环</h1><p>学生姓名：示例学生</p><p>所属班级：演示班级</p><h2>作业具体内容</h2><article class="question-item"><header>5. 必做 编程题 <span>强化训练5</span><a>查看源码</a></header><p>计算前N天的存款总额。</p><section><p>答案解析：</p><pre><code>int reference_answer = 42;</code></pre></section></article></main>`;
function domWith(extra) { return new JSDOM(base + extra, {runScripts: "outside-only", url: "https://school.example/homework?homeworkId=42"}); }
function capture(dom, editors = []) { return Details.extractDocument(dom.window.document, {editors}); }
function markdown(detail) { return Report.markdown(Report.buildDetail({detail, pageTitle: "作业详情", source: "https://school.example/homework", capturedAt: "2026-11-06T01:00:00Z"})); }
function models(dom) { return dom.window.eval("(" + Editors.captureLoadedEditors.toString() + ")()"); }

test("正文外独立源码弹窗进入MD，嵌套wrapper不重复，与参考代码分开", () => {
  const dom = domWith(`<div class="el-dialog__wrapper"><div role="dialog" class="el-dialog"><span class="el-dialog__title">查看源码 · 强化训练5</span><pre><code class="language-cpp">${html(source)}</code></pre></div></div>`);
  const detail = capture(dom);
  assert.equal(detail.sourceCodeBlocks.length, 1);
  const block = detail.sourceCodeBlocks[0];
  assert.equal(block.text, source); assert.equal(block.questionNumber, 5); assert.equal(block.sourceKind, "student");
  assert.equal(detail.questions[0].codeBlocks[0].context, "答案解析／参考代码");
  const md = markdown(detail);
  assert.match(md, /## 已打开弹窗中的源码/);
  assert.ok(md.includes("```cpp\n" + source + "\n```"));
  assert.equal(md.split(source).length - 1, 1);
  assert.ok(md.indexOf("int reference_answer") < md.indexOf("## 已打开弹窗中的源码"));
  dom.window.close();
});

test("readonly源码textarea读取当前value而非旧textContent，保留缩进运算符", () => {
  const dom = domWith(`<div role="dialog" aria-label="查看源码"><h2>查看源码</h2><textarea readonly>old</textarea></div>`);
  dom.window.document.querySelector("textarea").value = source;
  const detail = capture(dom); const block = detail.sourceCodeBlocks[0];
  assert.equal(block.text, source); assert.equal(block.complete, true); assert.equal(block.questionNumber, null);
  assert.match(markdown(detail), /题目未确认/); assert.match(detail.warnings.join(""), /不会自动猜测/);
  dom.window.close();
});

test("CodeMirror完整值优先于当前可见行，隐藏编辑器不读，不创建新实例", () => {
  const dom = domWith(`<div role="dialog"><h2>查看源码</h2><div class="CodeMirror"><div class="CodeMirror-code"><pre class="CodeMirror-line">visible line only</pre></div><textarea>bridge only</textarea></div></div><div class="CodeMirror" hidden></div>`);
  const [editor, hidden] = dom.window.document.querySelectorAll(".CodeMirror");
  editor.CodeMirror = {getValue: () => source};
  hidden.CodeMirror = {getValue: () => {throw new Error("hidden editor must not be read");}};
  const loaded = models(dom);
  assert.equal(loaded.length, 1);
  const detail = capture(dom, loaded);
  assert.equal(detail.sourceCodeBlocks[0].text, source); assert.equal(detail.sourceCodeBlocks[0].complete, true);
  assert.match(detail.sourceCodeBlocks[0].method, /CodeMirror/); assert.doesNotMatch(markdown(detail), /bridge only/);
  dom.window.close();
});

test("CodeMirror 6 从当前弹窗对应的文档模型读取完整源码", t => {
  const dom = domWith(`<div role="dialog"><h2>查看源码</h2>
    <div class="cm-editor"><div class="cm-content"><div class="cm-line">&#8203;</div></div></div>
    <div class="cm-editor"><div class="cm-content"><div class="cm-line">&#8203;</div></div></div></div>`);
  t.after(() => dom.window.close());
  const [node, unrelated] = dom.window.document.querySelectorAll(".cm-editor");
  const content = node.querySelector(".cm-content");
  const view = {dom: node, contentDOM: content, state: {doc: {length: source.length, toString: () => source}}};
  unrelated.querySelector(".cm-content").cmView = {view};
  for (const property of ["cmView", "cmTile"]) {
    delete content.cmView;
    delete content.cmTile;
    content[property] = property === "cmView" ? {view} : {root: {view}};
    const detail = capture(dom, models(dom));
    assert.equal(detail.sourceCodeBlocks.length, 1);
    assert.equal(detail.sourceCodeBlocks[0].text, source);
    assert.equal(detail.sourceCodeBlocks[0].complete, true);
    assert.match(detail.sourceCodeBlocks[0].method, /CodeMirror 6/);
  }
});

test("只有虚拟编辑器当前行时标记不完整，不冒充完整提交", () => {
  const dom = domWith(`<div role="dialog"><h2>源码</h2><div class="monaco-editor"><div class="view-lines"><div class="view-line">    total += i;</div></div></div></div>`);
  const detail = capture(dom);
  assert.equal(detail.sourceCodeBlocks[0].text, "    total += i;"); assert.equal(detail.sourceCodeBlocks[0].complete, false);
  assert.match(markdown(detail), /尚未确认完整/);
  dom.window.close();
});

test("Monaco按已显示编辑器关联具体model，不随意读取其他models", () => {
  const dom = domWith(`<div role="dialog"><h2>源码</h2><div class="monaco-editor"><div class="view-lines">one line</div></div></div>`);
  const element = dom.window.document.querySelector(".monaco-editor");
  dom.window.monaco = {editor: {getEditors: () => [{getDomNode: () => element, getModel: () => ({getValue: () => source})}], getModels: () => {throw new Error("unrelated models must not be enumerated");}}};
  const detail = capture(dom, models(dom));
  assert.equal(detail.sourceCodeBlocks[0].text, source); assert.equal(detail.sourceCodeBlocks[0].complete, true);
  dom.window.close();
});

test("已打开源码弹窗内同源iframe能读，无法访问的frame明确提示", () => {
  const dom = domWith(`<div role="dialog"><h2>查看源码</h2><iframe></iframe></div>`);
  const frame = dom.window.document.querySelector("iframe");
  frame.contentDocument.body.innerHTML = `<pre>${html(source)}</pre>`;
  assert.equal(capture(dom).sourceCodeBlocks[0].text, source);
  Object.defineProperty(frame, "contentDocument", {get: () => {throw new Error("cross-origin");}});
  const blocked = capture(dom);
  assert.equal(blocked.sourceCodeBlocks.length, 0); assert.match(blocked.warnings.join(""), /不允许|无法访问/);
  dom.window.close();
});

test("隐藏的旧源码弹窗不读取；解析弹窗不标成学生提交", () => {
  const dom = domWith(`<div role="dialog" hidden><h2>查看源码</h2><pre>old student source</pre></div><div role="dialog"><h2>答案解析／参考代码</h2><pre>int reference_only = 1;</pre></div>`);
  const detail = capture(dom);
  assert.equal(detail.sourceCodeBlocks.length, 1); assert.equal(detail.sourceCodeBlocks[0].sourceKind, "reference");
  assert.doesNotMatch(markdown(detail), /old student source/);
  dom.window.close();
});

test("源码在归档备份和恢复后仍保存原文，不改写源码中的反引号", () => {
  const dom = domWith(`<div role="dialog"><h2>查看源码</h2><pre>${html(source + '\n// ``` literal')}</pre></div>`);
  const detail = capture(dom); const report = Report.buildDetail({detail, pageTitle: "作业", capturedAt: "2026-11-06T01:00:00Z"});
  const now = Date.parse("2026-11-06T02:00:00Z");
  const state = Archive.add(Archive.initial(now), report, {className: "演示班级", lessonDate: "2026-11-06"}, now, "source").state;
  const restored = Archive.parseImport(JSON.stringify(Archive.backup(state.records, now)), "backup.json", {}, now)[0];
  assert.equal(restored.report.sourceCodeBlocks[0].text, source + '\n// ``` literal');
  assert.match(Report.markdown(restored.report), /````cpp/);
  dom.window.close();
});
