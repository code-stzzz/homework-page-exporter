const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {JSDOM} = require("jsdom");
const Report = require("../homework-exporter/report.js");
const options = {pollMs: 5, stableMs: 20, loadTimeoutMs: 450, closeTimeoutMs: 100, betweenMs: 0};
function page(count = 3) {
  const dom = new JSDOM(`<main><h1>第14课-循环</h1><p>学生姓名：示例学生</p><p>所属班级：演示班级</p><h2>作业具体内容</h2>${Array.from({length: count}, (_, i) => `<article class="question-item"><header>${i + 5}. 必做 编程题 <span>强化训练${i + 5}</span><a href="javascript:;">查看源码</a></header><p>演示题面，计算一个输入数的结果并输出。</p><pre>int reference_only = 42;</pre></article>`).join("")}</main>`, {runScripts: "outside-only", url: "https://school.example/homework?homeworkId=42"});
  for (const name of ["detail-extractor.js", "editor-reader.js", "extractor.js", "auto-source.js"]) dom.window.eval(fs.readFileSync(path.join(__dirname, "../homework-exporter", name), "utf8"));
  return dom;
}
function modal(dom, value, {close = true} = {}) {
  const dialog = dom.window.document.createElement("div"); dialog.setAttribute("role", "dialog");
  const title = dom.window.document.createElement("h2"); title.textContent = "查看源码";
  const code = dom.window.document.createElement("pre"); code.textContent = value;
  dialog.append(title, code);
  if (close) {const button = dom.window.document.createElement("button");button.type = "button";button.textContent = "关闭";button.addEventListener("click", () => dialog.remove());dialog.append(button);}
  dom.window.document.body.append(dialog); return dialog;
}
const md = state => Report.markdown(Report.buildDetail(state.snapshot));

test("三道编程题顺序打开、关闭并正确对应，源码集中进入一个MD", async () => {
  const dom = page(); const opened = [];
  [...dom.window.document.querySelectorAll("a")].forEach((link, i) => link.addEventListener("click", event => {
    event.preventDefault(); assert.equal(dom.window.document.querySelectorAll("[role=dialog]").length, 0);
    opened.push(i + 5); modal(dom, `#include <iostream>\nint answer_${i + 5} = ${i + 5};`);
  }));
  const api = dom.window.HomeworkAutoSources;
  api.start(dom.window.document, options); const state = await api.wait(dom.window.document);
  assert.equal(state.status, "complete"); assert.deepEqual(opened, [5, 6, 7]);
  assert.deepEqual(Array.from(state.snapshot.detail.sourceCodeBlocks, block => block.questionNumber), [5, 6, 7]);
  assert.equal(dom.window.document.querySelectorAll("[role=dialog]").length, 0);
  assert.match(md(state), /自动源码读取结果/); assert.match(md(state), /int answer_5 = 5;/); assert.match(md(state), /int answer_7 = 7;/);
  assert.equal(state.snapshot.detail.sourceCollection.success, 3);
  dom.window.close();
});

test("复用弹窗时等待新代码，不把上一题残留内容归到下一题", async () => {
  const dom = page(2); let reused;
  [...dom.window.document.querySelectorAll("a")].forEach((link, i) => link.addEventListener("click", event => {
    event.preventDefault();
    if (!reused) {
      reused = modal(dom, "int first_answer = 5;");
      const close = reused.querySelector("button"); close.replaceWith(close.cloneNode(true));
      reused.querySelector("button").addEventListener("click", () => {reused.hidden = true;});
    } else {
      reused.hidden = false;
      dom.window.setTimeout(() => {reused.querySelector("pre").textContent = "int second_answer = 6;";}, 90);
    }
  }));
  const api = dom.window.HomeworkAutoSources; api.start(dom.window.document, options);
  const state = await api.wait(dom.window.document);
  assert.equal(state.status, "complete");
  assert.equal(state.snapshot.detail.sourceCodeBlocks[1].text, "int second_answer = 6;");
  assert.equal(state.snapshot.detail.sourceCodeBlocks[1].questionNumber, 6);
  dom.window.close();
});

test("未刷新的旧弹窗超时保留失败记录，不重复填上一题源码", async () => {
  const dom = page(2); let reused;
  [...dom.window.document.querySelectorAll("a")].forEach(link => link.addEventListener("click", event => {
    event.preventDefault();
    if (!reused) {
      reused = modal(dom, "int previous_answer = 5;"); const close = reused.querySelector("button"); close.replaceWith(close.cloneNode(true));
      reused.querySelector("button").addEventListener("click", () => {reused.hidden = true;});
    } else reused.hidden = false;
  }));
  const api = dom.window.HomeworkAutoSources; api.start(dom.window.document, {...options, loadTimeoutMs: 150});
  const state = await api.wait(dom.window.document);
  assert.equal(state.status, "needs-manual"); assert.equal(state.snapshot.detail.sourceCodeBlocks.length, 1);
  assert.equal(state.items[1].status, "failed"); assert.match(state.items[1].reason, /上一题/);
  dom.window.close();
});

test("加载占位不会作为源码导出；失败后保留弹窗以便复制，后续题目待手动补充", async () => {
  const dom = page(3);
  [...dom.window.document.querySelectorAll("a")].forEach((link, i) => link.addEventListener("click", event => {
    event.preventDefault(); const dialog = modal(dom, "加载中...");
    if (i !== 1) {
      dialog.setAttribute("aria-busy", "true");
      dom.window.setTimeout(() => {dialog.querySelector("pre").textContent = `int loaded_${i} = ${i};`; dialog.removeAttribute("aria-busy");}, 50);
    }
  }));
  const api = dom.window.HomeworkAutoSources; api.start(dom.window.document, {...options, loadTimeoutMs: 200});
  const state = await api.wait(dom.window.document);
  assert.equal(state.snapshot.detail.sourceCodeBlocks.length, 1);
  assert.equal(state.status, "needs-manual");
  assert.equal(state.items[1].status, "failed"); assert.equal(state.items[2].status, "not-read");
  assert.equal(dom.window.document.querySelectorAll("[role=dialog]").length, 1);
  assert.match(state.message, /手动补充源码/);
  assert.doesNotMatch(JSON.stringify(state.snapshot.detail.sourceCodeBlocks), /加载中/);
  dom.window.close();
});

test("停止后保留已读取源码，未处理题目明确列出，关闭的插件可恢复状态", async () => {
  const dom = page(3); let count = 0;
  [...dom.window.document.querySelectorAll("a")].forEach(link => link.addEventListener("click", event => {
    event.preventDefault(); count++; modal(dom, count === 1 ? "int captured = 1;" : "加载中...");
    if (count === 2) dom.window.setTimeout(() => dom.window.HomeworkAutoSources.stop(dom.window.document), 30);
  }));
  const api = dom.window.HomeworkAutoSources; const started = api.start(dom.window.document, options);
  // Re-injection models reopening the popup; the job remains attached to the page.
  dom.window.eval(fs.readFileSync(path.join(__dirname, "../homework-exporter/auto-source.js"), "utf8"));
  assert.equal(dom.window.HomeworkAutoSources.status(dom.window.document).id, started.id);
  const state = await api.wait(dom.window.document);
  assert.equal(state.status, "stopped"); assert.equal(state.snapshot.detail.sourceCodeBlocks.length, 1);
  assert.equal(state.items[2].status, "not-read"); assert.match(md(state), /未读取/);
  assert.equal(dom.window.document.querySelectorAll("[role=dialog]").length, 1);
  dom.window.close();
});

test("已有其他弹窗时不点击；找不到安全关闭按钮时停止下一题", async () => {
  const dom = page(2); let opened = 0;
  const preexisting = modal(dom, "unsaved user content");
  assert.throws(() => dom.window.HomeworkAutoSources.start(dom.window.document, options), /先关闭/);
  assert.equal(preexisting.isConnected, true); preexisting.remove();
  dom.window.document.querySelectorAll("a").forEach(link => link.addEventListener("click", event => {event.preventDefault();opened++;modal(dom, "int answer = 1;", {close: false});}));
  const api = dom.window.HomeworkAutoSources; api.start(dom.window.document, options);
  const state = await api.wait(dom.window.document);
  assert.equal(opened, 1); assert.equal(state.status, "interrupted"); assert.equal(state.snapshot.detail.sourceCodeBlocks.length, 1);
  assert.equal(state.items[1].status, "not-read"); assert.match(state.message, /关闭按钮/);
  dom.window.close();
});

test("页面导航时停止，不把已采集结果显示到另一个学生页面", async () => {
  const dom = page(2);
  dom.window.document.querySelector("a").addEventListener("click", event => {
    event.preventDefault(); modal(dom, "加载中...");
    dom.window.setTimeout(() => dom.window.history.pushState({}, "", "?homeworkId=99"), 20);
  });
  const api = dom.window.HomeworkAutoSources; api.start(dom.window.document, options);
  assert.equal(await api.wait(dom.window.document), null);
  dom.window.close();
});

test("来源入口变成提交按钮或跳转链接时不点击，参考代码不能补齐学生源码", async () => {
  const dom = page(2); let clicked = 0;
  const links = dom.window.document.querySelectorAll("a");
  links[0].href = "https://school.example/other"; links[0].addEventListener("click", () => clicked++);
  links[1].addEventListener("click", event => {event.preventDefault();const dialog = modal(dom, "int reference = 7;");dialog.querySelector("h2").textContent = "答案解析／参考代码";});
  const api = dom.window.HomeworkAutoSources; api.start(dom.window.document, {...options, loadTimeoutMs: 150});
  const state = await api.wait(dom.window.document);
  assert.equal(clicked, 0); assert.equal(state.snapshot.detail.sourceCodeBlocks.length, 0);
  assert.match(state.items[0].reason, /跳转/); assert.equal(state.items[1].status, "failed");
  dom.window.close();
});

test("非源码弹窗里的代码不自动当作本题学生提交", async () => {
  const dom = page(1);
  dom.window.document.querySelector("a").addEventListener("click", event => {event.preventDefault();const dialog = modal(dom, "int unrelated = 42;");dialog.querySelector("h2").textContent = "其他信息";});
  const api = dom.window.HomeworkAutoSources; api.start(dom.window.document, {...options, loadTimeoutMs: 150});
  const state = await api.wait(dom.window.document);
  assert.equal(state.snapshot.detail.sourceCodeBlocks.length, 0); assert.equal(state.items[0].status, "failed");
  dom.window.close();
});

test("没有明确学生的班级页面不启动逐题点击", () => {
  const dom = page(1);
  dom.window.document.querySelector("main p").remove();
  assert.throws(() => dom.window.HomeworkAutoSources.start(dom.window.document, options), /单个学生/);
  dom.window.close();
});

test("手动工作台按题号只打开指定入口，保留源码供复制，并要求先关闭旧弹窗", () => {
  const dom = page(2); let opened = 0;
  dom.window.document.querySelectorAll("a")[1].addEventListener("click", event => {event.preventDefault();opened++;modal(dom, "int selected_six = 6;");});
  const doc = dom.window.document; const api = dom.window.HomeworkAutoSources;
  const metadata = dom.window.HomeworkDetails.extractDocument(doc).metadata;
  const request = {url: doc.location.href, metadata, questionNumber: 6};
  assert.equal(api.open(doc, request).questionNumber, 6); assert.equal(opened, 1);
  assert.match(doc.querySelector("[role=dialog] pre").textContent, /selected_six/);
  assert.throws(() => api.open(doc, request), /先复制并关闭/); assert.equal(opened, 1);
  dom.window.close();
});

test("手动打开源码同样拒绝学生变化、页面变化和会跳转或提交的入口", () => {
  const dom = page(1); const doc = dom.window.document; const api = dom.window.HomeworkAutoSources;
  const metadata = dom.window.HomeworkDetails.extractDocument(doc).metadata;
  const request = {url: doc.location.href, metadata, questionNumber: 5};
  assert.throws(() => api.open(doc, {...request, metadata: {...metadata, studentName: "其他学生"}}), /学生或课次/);
  assert.throws(() => api.open(doc, {...request, url: "https://school.example/other"}), /作业页已切换/);
  doc.querySelector("a").href = "https://school.example/other";
  assert.throws(() => api.open(doc, request), /跳转新页面/);
  assert.equal(doc.querySelector("[role=dialog]"), null);
  dom.window.close();
});
