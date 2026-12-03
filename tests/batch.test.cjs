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

test("展开长题卡后按题号保留题干，从无标题提交弹窗读取最新错题的完整源码", async t => {
  const stem = "请输出数组中最大值与最小值之和。";
  const dom = new JSDOM(`<main><div>第18课-数组应用</div><div>学生姓名 示例学员</div>
    <div>所属班级 演示班</div><div>上课时间 2026-11-28 15:32 - 18:30</div><div>题目总数 4</div>
    <div>最新答题结果 ${dot(1, true)}${dot(2, true)}${dot(3, false)}${dot(4, true)}</div><div>作业具体内容</div>
    <div><span>1.</span><span>必做填空题-有序</span><span>课后选择1</span><p>请写出循环条件。</p></div>
    <div><span>2.</span><span>必做编程题</span><span>判断下标</span><button data-question="2">查看源码</button><p>${"示例题干。".repeat(80)}</p></div>
    <div><span>3.</span><span>编程题极值求和</span><button data-question="3">查看源码</button><div>提交次数<span>1</span></div>
      <button class="expand">展开</button><p>${"示例题干。".repeat(80)}</p></div>
    <div><span>4.</span><span>必做组合题</span><span>进阶训练4</span><p>观察代码并回答问题。</p><p>1、</p><p>填入初值。</p><p>2、</p><p>填入结束条件。</p></div></main>`, {url: origin + detailPath(9020), runScripts: "outside-only"});
  t.after(() => dom.window.close());
  for (const name of ["detail-extractor.js", "editor-reader.js", "extractor.js", "auto-source.js"]) dom.window.eval(fs.readFileSync(path.join(root, name), "utf8"));
  const doc = dom.window.document;
  doc.querySelector(".expand").onclick = event => {
    event.currentTarget.insertAdjacentHTML("afterend", `<p>${stem}</p>`);
    event.currentTarget.textContent = "收起";
  };
  const opened = [];
  for (const button of doc.querySelectorAll("[data-question]")) button.onclick = () => {
    opened.push(Number(button.dataset.question));
    const dialog = doc.createElement("div");
    dialog.className = "ant-modal";
    dialog.innerHTML = '<div class="source-code"><div class="CodeMirror"><pre>editor viewport</pre></div></div>'
      + '<span>未通过</span><button>版本1</button><button aria-label="关闭">×</button>';
    dialog.querySelector(".CodeMirror").CodeMirror = {getValue: () => "int main() {\n  return 1;\n}"};
    dialog.querySelector("[aria-label]").onclick = () => dialog.remove();
    doc.body.append(dialog);
  };
  const engine = dom.window.HomeworkAutoSources;
  const {detail, plan} = await engine.captureBatch(doc, doc.location.href, {waitMs: 0});
  assert.deepEqual(Array.from(detail.questions, q => [q.number, q.title, q.type]), [
    [1, "课后选择1", "填空题"], [2, "判断下标", "编程题"], [3, "极值求和", "编程题"], [4, "进阶训练4", "组合题"]
  ]);
  assert.match(detail.questions[3].contentMarkdown, /填入结束条件/);
  assert.match(detail.questions[2].contentMarkdown, new RegExp(stem));
  assert.deepEqual(Array.from(plan.targets, q => q.questionNumber), [3]);
  const timing = {pollMs: 5, stableMs: 15, loadTimeoutMs: 520, betweenMs: 0};
  const request = {url: doc.location.href, metadata: detail.metadata, questionNumber: 3, questionTitle: "极值求和"};
  const out = await engine.batchCode(doc, request, timing);
  assert.equal(out.status, "success");
  assert.equal(out.blocks[0].questionNumber, 3);
  assert.equal(out.blocks[0].text, "int main() {\n  return 1;\n}");
  assert.equal(out.blocks[0].method, "CodeMirror 编辑器文本");
  assert.deepEqual(opened, [3]);
  assert.equal(doc.querySelector(".ant-modal"), null);
  const state = await engine.start(doc, {stepped: true, wrongOnly: true, expandQuestions: true, ...timing});
  const sidebar = await engine.advance(doc, state);
  assert.equal(sidebar.status, "complete");
  assert.match(sidebar.snapshot.detail.questions[2].contentMarkdown, new RegExp(stem));
  assert.equal(sidebar.snapshot.detail.sourceCodeBlocks[0].questionNumber, 3);
  assert.deepEqual(opened, [3, 3]);
  const {buildDetail, detailMarkdown} = require("../homework-exporter/report.js");
  const md = detailMarkdown(buildDetail(sidebar.snapshot));
  assert.match(md, /第 3 题 · 极值求和 · 学生提交源码/);
  assert.match(md, new RegExp(stem));
  assert.match(md, /int main\(\) \{\n  return 1;\n\}/);
});

test("源码窗口明确标注其他题号时不归入当前错题", async t => {
  const dom = new JSDOM(sampleDetail(), {url: origin + detailPath(9021)});
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  doc.querySelector('[data-number="5"]').onclick = () => {
    const dialog = doc.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.innerHTML = "<h2>第 6 题 · 查看源码</h2><pre>int wrong_question;</pre><button>关闭</button>";
    dialog.querySelector("button").onclick = () => dialog.remove();
    doc.body.append(dialog);
  };
  const engine = require("../homework-exporter/auto-source.js");
  const detail = detailParser.extractDocument(doc);
  const result = await engine.batchCode(doc, {url: doc.location.href, metadata: detail.metadata, questionNumber: 5, questionTitle: "数组元素最大值"},
    {loadTimeoutMs: 110, stableMs: 10, pollMs: 5});
  assert.equal(result.status, "failed");
  assert.deepEqual(result.blocks, []);
});

function listPage(href, ids, total = 3) {
  return new JSDOM(`<main><label><input type="radio" checked>待批改</label>
    <table><thead><tr><th>学生姓名</th></tr></thead><tbody>${ids.map(id => `<tr data-row-key="${id}"><td>虚构${id}</td></tr>`).join("")}</tbody></table>
    <table><tbody>${ids.map(id => `<tr data-row-key="${id}"><td>示例C++</td><td>2026-11-28</td></tr>`).join("")}</tbody></table>
    <table><tbody>${ids.map(id => `<tr data-row-key="${id}"><td><a href="${detailPath(id)}">批改作业</a></td></tr>`).join("")}</tbody></table>
    <div class="ant-pagination-total-text">共 ${total} 条</div></main>`, {url: href});
}

test("固定列重新排序及表格文字变化时，按作业 ID 打开已确认的入口", t => {
  const dom = listPage(url, [11, 12]);
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  const first = List.scan(doc, scope);
  assert.deepEqual(first.entries.map(row => row.target.homeworkId), ["11", "12"]);
  assert.match(first.entries[1].label, /虚构12.*示例C\+\+/);
  assert.equal(first.gradingLabel, "待批改");
  doc.querySelector("td").textContent = "页面刷新";
  const actions = doc.querySelector("table:last-of-type tbody");
  actions.prepend(actions.lastElementChild);
  const request = {...scope, total: first.total, entry: first.entries[1]};
  assert.equal(List.openRow(doc, request).target.homeworkId, "12");
  doc.querySelector(".ant-pagination-total-text").textContent = "共 4 条";
  assert.deepEqual(List.openRow(doc, request), {total: 4});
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
  const actions = link.closest("tbody");
  actions.prepend(actions.lastElementChild);
  assert.equal(List.openRow(doc, {...scope, total: ready.total, entry: ready.entries[0]}).clicked, true);
  assert.equal(clicked, 1);
  link.href = "https://unrelated.example/";
  assert.equal(List.scan(doc, scope).ready, false);
  link.outerHTML = "<form><button>批改作业</button></form>";
  assert.equal(List.scan(doc, scope).ready, false);
});

test("没有作业链接和行键时用姓名与课次定位，拒绝匹配到两条相同记录", t => {
  const dom = new JSDOM(`<div class="ant-table">
    <table><thead><tr><th>学生姓名</th><th>单课名称</th><th>批改状态</th></tr></thead><tbody>
    <tr><td>虚构甲</td><td>循环练习</td><td>待批改</td></tr><tr><td>虚构乙</td><td>分支练习</td><td>待批改</td></tr>
    </tbody></table><table><tbody>
    <tr><td><a>批改作业</a></td></tr><tr><td><a>批改作业</a></td></tr>
    </tbody></table></div><div>共 2 条</div>`, {url});
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  const [details, operations] = doc.querySelectorAll("tbody");
  const first = List.scan(doc, scope);
  const request = {...scope, total: first.total, entry: first.entries[0]};
  let clicks = 0;
  operations.querySelector("a").addEventListener("click", () => clicks++);
  details.firstElementChild.lastElementChild.textContent = "已加载";
  details.prepend(details.lastElementChild);
  operations.prepend(operations.lastElementChild);
  assert.equal(List.openRow(doc, request).clicked, true);
  details.firstElementChild.innerHTML = details.lastElementChild.innerHTML;
  assert.match(List.openRow(doc, request).reason, /无法唯一定位/);
  const ambiguous = List.scan(doc, scope).entries[0];
  details.firstElementChild.firstElementChild.textContent = "另一个学员";
  assert.match(List.openRow(doc, {...request, entry: ambiguous}).reason, /无法唯一定位/);
  assert.equal(clicks, 1);
});

function anonymousList(href, ids, total) {
  return new JSDOM(`<main><table><tbody>${ids.map(() => "<tr><td>虚构学员</td></tr>").join("")}</tbody></table>
    <table><tbody>${ids.map(id => `<tr><td><a data-fixture-id="${id}">批改作业</a></td></tr>`).join("")}</tbody></table>
    <div>共 ${total} 条</div></main>`, {url: href});
}

function setupWorker(t, {makeList = (href, ids) => listPage(href, ids), savedJob, startUrl = url, recoverSource = false} = {}) {
  const store = new Map();
  if (savedJob) store.set(JSON.stringify("active"), savedJob);
  const pageLogs = [], sourceLogs = [], generated = [], runnerVisibility = [];
  const tabs = new Map([[1, {id: 1, windowId: 9, url: startUrl, status: "complete"}]]);
  const startScope = List.parseList(startUrl);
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
        runnerVisibility.push(info.active);
        const tab = {id: 2, status: "complete", ...info}; tabs.set(2, tab); return tab;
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
        if (call.includes(".scan(")) pageLogs.push(page);
        const dom = makeList(current, page === 1 ? [11, 12] : [13], pageLogs.length);
        try {
          if (call.includes(".scan(")) {
            return [{result: List.scan(dom.window.document, args[0])}];
          }
          for (const link of dom.window.document.querySelectorAll("[data-fixture-id]")) {
            link.addEventListener("click", () => {
              tabs.get(2).url = new URL(detailPath(link.dataset.fixtureId), current).href;
            });
          }
          return [{result: List.openRow(dom.window.document, args[0])}];
        } finally { dom.window.close(); }
      }
      const id = List.detailUrl(current).homeworkId;
      if (call.includes(".batchCode(")) {
        sourceLogs.push([id, args[0].questionNumber]);
        if (recoverSource && tabs.get(2).active && args[0].extendedWait) {
          return [{result: {status: "success", closed: true, blocks: [
            {sourceKind: "student", questionNumber: args[0].questionNumber, text: "int main() { return 0; }", complete: true}
          ]}}];
        }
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
    listener({type: "homework-batch", action, windowId: 9, tabId: 1, key: startScope.key, page: startScope.page, ...fields}, {id: "test", url: "chrome-extension://test/popup.html"}, resolve);
  });
  async function done() {
    for (let i = 0; i < 400; i++) {
      const response = await send("status");
      if (response.state && response.state.status !== "running") return response.state;
      await sleep(20);
    }
    assert.fail("批次未结束");
  }
  return {send, done, pageLogs, sourceLogs, generated, tabs, runnerVisibility};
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

test("只有异常记录进入前台重试并启用延长等待，补齐后保留同一批作业", async t => {
  const worker = setupWorker(t, {recoverSource: true});
  await worker.send("start", {mode: "all"});
  const before = await worker.done();
  assert.equal(before.partial, 1);
  assert.equal((await worker.send("retry", {jobId: before.id})).ok, true);
  const after = await worker.done();
  assert.equal(after.id, before.id);
  assert.equal(after.succeeded, 3);
  assert.equal(after.partial, 0);
  assert.deepEqual(worker.runnerVisibility, [false, true]);
  assert.deepEqual(worker.sourceLogs, [["12", 5], ["12", 5]]);
  const {batch} = await worker.send("export", {jobId: after.id});
  assert.equal(batch.records[1].sourceOutcomes[0].status, "success");
  assert.equal(batch.records[1].detail.sourceCodeBlocks[0].text, "int main() { return 0; }");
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

test("发现两页后返回列表，显示文字、行顺序与固定列变化仍能采集全部作业", async t => {
  const worker = setupWorker(t, {makeList(href, ids, visit) {
    const dom = listPage(href, visit > 2 ? [...ids].reverse() : ids);
    if (visit > 2) {
      const doc = dom.window.document;
      doc.querySelector("table").remove();
      doc.querySelector("td").textContent = "动态状态";
    }
    return dom;
  }});
  await worker.send("start", {mode: "all"});
  const state = await worker.done();
  assert.equal(state.status, "complete");
  assert.equal(state.processed, 3);
  assert.equal(state.duplicates, 0);
  const {batch} = await worker.send("export", {jobId: state.id});
  assert.deepEqual(Array.from(batch.records, record => record.homeworkId), ["11", "12", "13"]);
});

test("同一筛选的总条数实际变化时暂停，点击继续仍保留已确认的范围", async t => {
  const worker = setupWorker(t, {makeList(href, ids, visit) { return listPage(href, ids, visit > 2 ? 4 : 3); }});
  await worker.send("start", {mode: "all"});
  const state = await worker.done();
  assert.equal(state.status, "interrupted");
  assert.equal(state.processed, 0);
  assert.match(state.message, /从 3 条变为 4 条/);
  await worker.send("resume", {jobId: state.id});
  assert.equal((await worker.done()).status, "interrupted");
});

test("行被另一份作业替换但总数未变时，记录异常并继续剩余作业", async t => {
  const worker = setupWorker(t, {makeList(href, ids, visit) {
    return listPage(href, visit > 2 ? ids.map(id => id === 11 ? 99 : id) : ids);
  }});
  await worker.send("start", {mode: "all"});
  const state = await worker.done();
  assert.equal(state.status, "complete");
  assert.equal(state.failed, 1);
  const {batch} = await worker.send("export", {jobId: state.id});
  assert.match(batch.records[0].reason, /无法唯一定位/);
  assert.deepEqual(Array.from(batch.records.slice(1), record => record.homeworkId), ["12", "13"]);
});

test("升级后继续旧版停在零进度且缺少行键的批次，会重新核对原筛选再读取", async t => {
  const worker = setupWorker(t, {savedJob: {
    id: "legacy", windowId: 9, scope, mode: "all", phase: "read", status: "interrupted", expected: 3,
    pages: [{page: 1, signature: "old"}], queue: [{page: 1, index: 0, key: null, target: null}], results: {}, homeworks: {}
  }});
  assert.equal((await worker.send("resume", {jobId: "legacy"})).ok, true);
  const state = await worker.done();
  assert.equal(state.status, "complete");
  assert.equal(state.processed, 3);
  assert.deepEqual(worker.pageLogs.slice(0, 2), [1, 2]);
});

test("重试旧版 29 条全失败批次，跨两页点击无标识入口并取得 29 份详情", async t => {
  const startUrl = url.replace("limit=2&", "limit=20&");
  const scope = List.parseList(startUrl);
  assert.equal(scope.limit, 20);
  const ids = Array.from({length: 29}, (_, index) => 101 + index);
  const queue = ids.map((_, index) => ({page: Math.floor(index / 20) + 1, index: index % 20, key: null, identity: null, target: null}));
  const worker = setupWorker(t, {
    startUrl,
    makeList(href) {
      const page = List.parseList(href).page;
      return anonymousList(href, ids.slice((page - 1) * 20, page * 20), 29);
    },
    savedJob: {
      id: "anonymous-29", windowId: 9, scope, mode: "all", phase: "read", status: "complete", expected: 29,
      pages: [{page: 1, count: 20}, {page: 2, count: 9}], queue,
      results: Object.fromEntries(queue.map((_, index) => [index, "failed"])), homeworks: {}
    }
  });
  assert.equal((await worker.send("retry", {jobId: "anonymous-29"})).ok, true);
  const state = await worker.done();
  assert.equal(state.succeeded, 29);
  assert.equal(state.failed, 0);
  assert.match(state.message, /已采集 29\/29/);
  const {batch} = await worker.send("export", {jobId: state.id});
  assert.deepEqual(Array.from(batch.records, record => record.homeworkId), ids.map(String));
  assert.ok(batch.records.every(record => record.detail && record.source.includes("homeworkId=")));
});

test("无标识入口在翻页期间重排时，按详情 ID 去重再遍历页面补齐", async t => {
  const worker = setupWorker(t, {makeList(href, ids, visit) {
    return anonymousList(href, visit >= 4 ? [...ids].reverse() : ids, 3);
  }});
  await worker.send("start", {mode: "all"});
  const state = await worker.done();
  assert.equal(state.succeeded, 2);
  assert.equal(state.partial, 1);
  assert.equal(state.duplicates, 0);
  const {batch} = await worker.send("export", {jobId: state.id});
  assert.deepEqual(Array.from(batch.records, record => record.homeworkId), ["11", "12", "13"]);
  assert.deepEqual(worker.sourceLogs, [["12", 5]]);
});
