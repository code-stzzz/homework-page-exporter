const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {JSDOM} = require("jsdom");
const root = path.join(__dirname, "../homework-exporter");
const List = require("../homework-exporter/batch-list.js");
const detailParser = require("../homework-exporter/detail-extractor.js");
const origin = "https://new-teacher-vip.xiaomawang.com";
const url = origin + "/feedback/allHomeworks?checkedRadio=1&courseType=2&endTime=1796227199&limit=2&page=1&startTime=1794931200&subjectType=3&tabType=1";
const detailPath = id => `/feedback/allHomeworks/edit-course4?homeworkId=${id}&subjectType=3`;
const scope = List.parseList(url);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const dot = (number, correct) => `<span style="background:${correct ? "#67c23a" : "#f56c6c"}">${number}</span>`;

function sampleDetail({wrong = true} = {}) {
  const numbers = [1, 2, 3, 4, 5, 6];
  return `<main><div><span>第18课-数组应用</span><span>返 回</span><div>学生姓名 示例学员</div>
    <div>所属班级 演示班</div><div>上课时间 2026-11-28 15:32 - 18:30</div><div>提交时间 2026-11-28 18:01</div></div>
    <div>题目总数 6</div><div>答对 5</div><div>答错 0</div><div>创作题 1</div>
    <div><span>首次答题结果</span>${numbers.map(n => dot(n, ![2, 6].includes(n))).join("")}</div>
    <div><span>最新答题结果</span>${numbers.map(n => dot(n, !wrong || ![4, 5].includes(n))).join("")}</div>
    <div>作业具体内容</div><div class="platform-question-list">
    ${numbers.map(n => `<div class="platform-card"><div><div>${n}.</div><span>必做</span>
    <span>${n > 4 ? "编程题" : "单选题"}</span><span>${n === 6 ? "差距" : n === 5 ? "数组元素最大值" : `进阶训练${n}`}</span>
    ${n > 4 ? `<span class="source" data-number="${n}">查看源码</span>` : ""}</div>
    <div><p>核对数组下标与边界。</p><a>展开</a></div>
    ${n > 4 ? "<div><span>提交次数</span><span>5</span><span>正确次数</span><span>2</span><span>正确率</span><span>40%</span></div>" : ""}</div>`).join("")}
    </div><div>作业总评</div></main>`;
}

test("实页结构回归：进阶训练与任意命名的编程题按题序识别，学员栏不进入课次名称", t => {
  const dom = new JSDOM(sampleDetail({wrong: false}), {url: origin + detailPath(9005)});
  t.after(() => dom.window.close());
  const detail = detailParser.extractDocument(dom.window.document);
  assert.equal(detail.metadata.lessonName, "第18课-数组应用");
  assert.equal(detail.questions.length, 6);
  assert.deepEqual(detail.questions.map(q => q.title), ["进阶训练1", "进阶训练2", "进阶训练3", "进阶训练4", "数组元素最大值", "差距"]);
  assert.ok(detail.questions.every(q => q.numberVerified));
  assert.equal(detail.questions[5].historicalCorrectRate, "40%");
  assert.equal(detail.questions[5].initialResult, "incorrect");
  assert.equal(detail.questions[5].latestResult, "correct");
  const engine = require("../homework-exporter/auto-source.js");
  assert.deepEqual(engine.wrongSourcePlan(detail), {targets: [], unresolved: []});
});

test("仅打开最新仍错的编程题，跳过错的单选题和已订正编程题", async t => {
  const dom = new JSDOM(sampleDetail(), {url: origin + detailPath(9005), runScripts: "outside-only"});
  t.after(() => dom.window.close());
  for (const name of ["detail-extractor.js", "editor-reader.js", "extractor.js", "auto-source.js"]) dom.window.eval(fs.readFileSync(path.join(root, name), "utf8"));
  const doc = dom.window.document;
  const opened = [];
  for (const button of doc.querySelectorAll(".source")) button.addEventListener("click", () => {
    opened.push(Number(button.dataset.number));
    const modal = doc.createElement("div");
    modal.setAttribute("role", "dialog");
    modal.innerHTML = "<h2>查看源码</h2><pre>int wrong_current = 1;</pre><button>关闭</button>";
    modal.querySelector("button").onclick = () => modal.remove();
    doc.body.append(modal);
  });
  const engine = dom.window.HomeworkAutoSources;
  const detail = engine.capture(doc).detail;
  const plan = engine.wrongSourcePlan(detail);
  assert.deepEqual(Array.from(plan.targets, value => value.questionNumber), [5]);
  const noClick = await engine.batchCode(doc, {url: doc.location.href, questionNumber: 6, questionTitle: "差距", metadata: detail.metadata});
  assert.equal(noClick.status, "skipped");
  const result = await engine.batchCode(doc, {url: doc.location.href, questionNumber: 5, questionTitle: "数组元素最大值", metadata: detail.metadata}, {pollMs: 5, stableMs: 20, loadTimeoutMs: 300});
  assert.equal(result.status, "success");
  assert.deepEqual(opened, [5]);
  assert.equal(result.blocks[0].questionNumber, 5);
  assert.equal(result.blocks[0].text, "int wrong_current = 1;");
  assert.equal(doc.querySelector("[role=dialog]"), null);
});

test("批次只展开已识别题目，保留正文而不打开已通过源码", async t => {
  const dom = new JSDOM(sampleDetail({wrong: false}), {url: origin + detailPath(9005), runScripts: "outside-only"});
  t.after(() => dom.window.close());
  for (const name of ["detail-extractor.js", "editor-reader.js", "extractor.js", "auto-source.js"]) dom.window.eval(fs.readFileSync(path.join(root, name), "utf8"));
  const doc = dom.window.document;
  for (const link of doc.querySelectorAll(".platform-card a")) link.addEventListener("click", () => {
    link.textContent = "收起";
    link.insertAdjacentHTML("beforebegin", "<p>展开后的参考解析</p>");
  });
  const result = await dom.window.HomeworkAutoSources.captureBatch(doc, doc.location.href, {waitMs: 0});
  assert.equal(result.detail.questions.length, 6);
  assert.equal(result.remainingCollapsed, 0);
  assert.match(result.detail.questions[5].contentMarkdown, /展开后的参考解析/);
  assert.equal(result.plan.targets.length, 0);
});

function listPage(href, ids, total = 3) {
  return new JSDOM(`<main><label><input type="radio" checked>待批改</label>
    <table><thead><tr><th>学生姓名</th></tr></thead><tbody>${ids.map(id => `<tr data-row-key="${id}"><td>虚构${id}</td></tr>`).join("")}</tbody></table>
    <table><tbody>${ids.map(id => `<tr data-row-key="${id}"><td>示例C++</td><td>2026-11-28</td></tr>`).join("")}</tbody></table>
    <table><tbody>${ids.map(id => `<tr data-row-key="${id}"><td><a href="${detailPath(id)}">批改作业</a></td></tr>`).join("")}</tbody></table>
    <div class="ant-pagination-total-text">共 ${total} 条</div></main>`, {url: href});
}

test("分表固定列按行键导出，两页数量与当前筛选一致，列表变化时拒绝打开", t => {
  const dom = listPage(url, [11, 12]);
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  const first = List.scan(doc, scope);
  assert.deepEqual(first.entries.map(row => row.target.homeworkId), ["11", "12"]);
  assert.match(first.entries[1].label, /虚构12.*示例C\+\+/);
  assert.equal(first.gradingLabel, "待批改");
  assert.equal(List.openRow(doc, {...scope, signature: first.signature, index: 1}).target.homeworkId, "12");
  doc.querySelector("td").textContent = "页面刷新";
  assert.throws(() => List.openRow(doc, {...scope, signature: first.signature, index: 1}), /内容已刷新/);
  assert.equal(List.parseList(url.replace("subjectType=3", "subjectType=2")), null);
  assert.equal(List.detailUrl("https://other.example" + detailPath(11)), null);
});

test("无 href 的平台操作使用唯一页面入口，拒绝会提交表单的按钮和外站链接", t => {
  const dom = listPage(url, [11, 12]);
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  const link = doc.querySelector("a");
  link.removeAttribute("href");
  let clicked = 0;
  link.addEventListener("click", () => clicked++);
  const ready = List.scan(doc, scope);
  assert.equal(ready.ready, true);
  assert.equal(List.openRow(doc, {...scope, signature: ready.signature, index: 0}).clicked, true);
  assert.equal(clicked, 1);
  link.href = "https://unrelated.example/";
  assert.equal(List.scan(doc, scope).ready, false);
  link.outerHTML = "<form><button>批改作业</button></form>";
  assert.equal(List.scan(doc, scope).ready, false);
});

function setupWorker(t) {
  const store = new Map();
  const pageLogs = [], sourceLogs = [], generated = [];
  const tabs = new Map([[1, {id: 1, windowId: 9, url, status: "complete"}]]);
  let listener;
  const db = {
    transaction() {
      const tx = {objectStore: () => ({
        get(key) {
          const request = {};
          setImmediate(() => { request.result = structuredClone(store.get(JSON.stringify(key))); request.onsuccess(); });
          return request;
        },
        put(value, key) {
          store.set(JSON.stringify(key), structuredClone(value));
          setImmediate(() => tx.oncomplete?.());
        }
      })};
      return tx;
    }
  };
  const chrome = {
    runtime: {
      id: "test",
      getURL: name => "chrome-extension://test/" + name,
      onMessage: {addListener(fn) { listener = fn; }},
      async sendNativeMessage(host, message) {
        assert.equal(host, "com.homework.feedback"); generated.push(structuredClone(message));
        return {ok: true, directory: "local/test"};
      }
    },
    tabs: {
      query: async () => [tabs.get(1)],
      get: async id => tabs.get(id),
      create: async info => {
        assert.equal(info.active, false); const tab = {id: 2, status: "complete", ...info}; tabs.set(2, tab); return tab;
      },
      update: async (id, info) => {assert.equal(id, 2); Object.assign(tabs.get(id), info);},
      remove: async id => {assert.equal(id, 2); tabs.delete(id);}
    },
    scripting: {async executeScript({target, files, func, args}) {
      assert.equal(target.tabId, 2);
      if (files) return [{documentId: "test-doc"}];
      const call = func.toString();
      const current = tabs.get(2).url;
      if (call.includes("HomeworkBatchList")) {
        const page = List.parseList(current).page;
        const dom = listPage(current, page === 1 ? [11, 12] : [13]);
        try {
          if (call.includes(".scan(")) {
            pageLogs.push(page);
            return [{result: List.scan(dom.window.document, args[0])}];
          }
          return [{result: List.openRow(dom.window.document, args[0])}];
        } finally { dom.window.close(); }
      }
      const id = List.detailUrl(current).homeworkId;
      if (call.includes(".batchCode(")) {
        sourceLogs.push([id, args[0].questionNumber]);
        return [{result: {status: "failed", reason: "演示编辑器无法读取", closed: true}}];
      }
      const dom = new JSDOM(sampleDetail({wrong: id === "12"}), {url: current});
      try {
        const detail = detailParser.extractDocument(dom.window.document);
        const plan = require("../homework-exporter/auto-source.js").wrongSourcePlan(detail);
        return [{result: {detail, plan}}];
      } finally { dom.window.close(); }
    }}
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, "batch-service.js"), "utf8"), {
    HomeworkBatchList: List, chrome, console, crypto: globalThis.crypto, setTimeout, TextEncoder,
    indexedDB: { open() { const request = {}; setImmediate(() => { request.result = db; request.onsuccess(); }); return request; } }
  });
  const send = (action, fields = {}) => new Promise(resolve => {
    listener({type: "homework-batch", action, windowId: 9, tabId: 1, key: scope.key, page: 1, ...fields}, {id: "test", url: "chrome-extension://test/popup.html"}, resolve);
  });
  async function done() {
    for (let i = 0; i < 100; i++) {
      const response = await send("status");
      if (response.state && response.state.status !== "running") return response.state;
      await sleep(20);
    }
    assert.fail("批次未结束");
  }
  return {send, done, pageLogs, sourceLogs, generated, tabs};
}

test("后台确认全量分页，失败源码记为部分结果并继续，完成后自动调用本机反馈", async t => {
  const worker = setupWorker(t);
  assert.equal((await worker.send("start", {mode: "all", autoGenerate: true})).ok, true);
  const done = await worker.done();
  assert.equal(done.status, "complete");
  assert.equal(done.expected, 3);
  assert.equal(done.succeeded, 2);
  assert.equal(done.partial, 1);
  assert.deepEqual(worker.sourceLogs, [["12", 5]]);
  assert.ok(worker.pageLogs.includes(2));
  assert.equal(worker.generated[0].batch.records.length, 3);
  assert.equal(worker.generated[0].batch.records[1].sourceOutcomes[0].status, "failed");
  assert.equal(worker.tabs.get(1).url, url);
  assert.equal(worker.tabs.has(2), false);
});

test("单样本只出一份，导出包不带同页其他学生的原始行", async t => {
  const worker = setupWorker(t);
  await worker.send("start", {mode: "sample", sampleRow: 2});
  const done = await worker.done();
  assert.equal(done.expected, 3);
  assert.equal(done.discovered, 1);
  const {batch} = await worker.send("export", {jobId: done.id});
  assert.equal(batch.records[0].homeworkId, "12");
  assert.doesNotMatch(JSON.stringify(batch), /虚构11/);
});
