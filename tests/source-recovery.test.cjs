const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {JSDOM} = require("jsdom");
const root = path.join(__dirname, "../homework-exporter");
const turn = () => new Promise(resolve => setImmediate(resolve));
const copy = value => JSON.parse(JSON.stringify(value));
function paused(itemId = "0") {
  return {id: "job", running: false, status: "needs-manual", message: "暂停等待补充", pendingManual: {itemId, questionNumber: 5 + Number(itemId), questionTitle: `强化训练${5 + Number(itemId)}`, reason: "加载超时"}, snapshot: {detail: {metadata: {studentName: "示例学生", className: "演示班", lessonName: "演示循环课"}}}};
}
function service(initial = {...paused(), running: true, pendingManual: null}) {
  let value = initial, url = "https://school.example/detail?homeworkId=42", serial = 0, listener, closed = false, resumeArgs;
  const data = {}, timers = new Map(), windows = [];
  const chrome = {
    runtime: {id: "test", getURL: path => "chrome-extension://test/" + path, onMessage: {addListener: fn => {listener = fn;}}},
    storage: {session: {get: async key => ({[key]: copy(data[key] || [])}), set: async values => {Object.assign(data, copy(values));}}},
    tabs: {get: async id => ({id, url}), update: async id => ({id, windowId: 1})},
    windows: {create: async options => {windows.push(options);closed = false;return {id: 100};}, update: async () => {if (closed) throw new Error("Window closed");}},
    scripting: {executeScript: async args => {
      if (args.files) return [];
      if (args.args) {resumeArgs = copy(args.args[0]);value = {...value, running: true, pendingManual: null};}
      return [{result: copy(value)}];
    }}
  };
  const context = vm.createContext({chrome, crypto: {randomUUID: () => "token-" + (++serial)}, Date, setTimeout: fn => {const id = ++serial;timers.set(id, fn);return id;}, clearTimeout: id => timers.delete(id)});
  vm.runInContext(fs.readFileSync(path.join(root, "source-recovery-service.js"), "utf8"), context);
  const send = (message, sender = {id: "test", url: "chrome-extension://test/popup.html"}) => new Promise(resolve => listener({type: "homework-source-recovery", ...message}, sender, resolve));
  const tick = async () => {const pending = [...timers.values()];timers.clear();pending.forEach(fn => fn());for (let i = 0; i < 5; i++) await turn();};
  return {send, tick, windows, data, setState: next => {value = next;}, setUrl: next => {url = next;}, close: () => {closed = true;}, resumed: () => resumeArgs};
}

test("工具栏关闭后后台仍检查任务，失败时自动打开本题窗口，同一题只自动打开一次", async () => {
  const worker = service();
  assert.equal((await worker.send({action: "watch", tabId: 42, jobId: "job"})).ok, true);
  assert.equal(worker.windows.length, 0);
  worker.setState(paused()); await worker.tick();
  assert.equal(worker.windows.length, 1); assert.equal(worker.windows[0].width, 520);
  assert.match(worker.windows[0].url, /source-recovery.html#token-/);
  assert.doesNotMatch(worker.windows[0].url, /homeworkId|示例学生/);
  await worker.send({action: "watch", tabId: 42, jobId: "job"}); assert.equal(worker.windows.length, 1);
  worker.close(); await worker.send({action: "open", tabId: 42, jobId: "job"}); assert.equal(worker.windows.length, 2);
});

test("补充操作绑定原任务和当前题目，继续后后台恢复检测，其他网页不能补充", async () => {
  const worker = service(paused()); await worker.send({action: "watch", tabId: 42, jobId: "job"});
  const record = worker.data.homeworkSourceRecoveryV1[0];
  const sender = {id: "test", url: "chrome-extension://test/source-recovery.html#" + record.token};
  const request = {action: "resume", token: record.token, itemId: "0", text: "\n  int preserved = 5;\n", complete: true};
  assert.equal((await worker.send(request, {id: "test", url: "https://school.example/detail"})).ok, false);
  assert.equal((await worker.send(request, sender)).ok, true);
  assert.equal(worker.resumed().jobId, "job"); assert.equal(worker.resumed().itemId, "0"); assert.equal(worker.resumed().text, request.text);
  worker.setState(paused("1")); await worker.tick();
  assert.equal(worker.data.homeworkSourceRecoveryV1[0].lastShownItemId, "1");
  assert.equal(worker.windows.length, 1); // The open window is reused for the next failed question.
  worker.setUrl("https://school.example/detail?homeworkId=99");
  assert.equal((await worker.send({...request, itemId: "1"}, sender)).ok, false);
  assert.equal(worker.resumed().itemId, "0");
});

function recovery(handler) {
  const dom = new JSDOM(fs.readFileSync(path.join(root, "source-recovery.html"), "utf8"), {url: "https://extension.test/source-recovery.html#fixture", runScripts: "outside-only"});
  dom.window.chrome = {runtime: {sendMessage: handler}};
  dom.window.eval(fs.readFileSync(path.join(root, "source-recovery.js"), "utf8") + "\nwindow.testRefresh = refresh;");
  return dom;
}
test("失败窗口自动带上学生和题号，复制时草稿保留；保存后进入下一题，不重复使用旧代码", async t => {
  let current = paused(), saved;
  const dom = recovery(async message => {
    if (message.action === "resume") {saved = copy(message);current = paused("1");}
    return {ok: true, state: copy(current)};
  });
  t.after(() => dom.window.close());
  await turn(); const doc = dom.window.document;
  assert.match(doc.getElementById("question").textContent, /第 5 题/); assert.match(doc.getElementById("student").textContent, /示例学生/);
  const code = "\nint answer = 5;\n\t// keep\n"; doc.getElementById("code").value = code;
  dom.window.dispatchEvent(new dom.window.Event("blur"));
  await dom.window.testRefresh(); assert.equal(doc.getElementById("code").value, code);
  doc.getElementById("complete").click(); doc.getElementById("saveContinue").click(); await turn();
  assert.equal(saved.itemId, "0"); assert.equal(saved.text, code); assert.equal(saved.complete, true);
  assert.match(doc.getElementById("question").textContent, /第 6 题/);
  assert.equal(doc.getElementById("code").value, ""); assert.equal(doc.getElementById("complete").checked, false);
  dom.window.close();
});
test("窗口拒绝空粘贴，后台失败后草稿仍在；跳过与稍后补充具有不同操作", async () => {
  let attempts = 0, skipped = false, closed = false;
  const dom = recovery(async message => {
    if (message.action === "resume") {attempts++; if (message.skip) {skipped = true;return {ok: true, state: {...paused(), running: true, pendingManual: null}};}return {ok: false, error: "作业页已切换"};}
    return {ok: true, state: paused()};
  });
  await turn(); const doc = dom.window.document; const closeWindow = dom.window.close.bind(dom.window);
  doc.getElementById("saveContinue").click(); await turn(); assert.equal(attempts, 0);
  doc.getElementById("code").value = "int pending = 1;"; doc.getElementById("saveContinue").click(); await turn();
  assert.equal(doc.getElementById("code").value, "int pending = 1;"); assert.match(doc.getElementById("status").textContent, /已切换/);
  dom.window.close = () => {closed = true;}; doc.getElementById("later").click(); assert.equal(closed, true); assert.equal(attempts, 1);
  doc.getElementById("skip").click(); await turn(); assert.equal(skipped, true); assert.equal(doc.getElementById("editor").hidden, true);
  closeWindow();
});
