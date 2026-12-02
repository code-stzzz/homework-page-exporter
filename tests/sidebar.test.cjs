const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {JSDOM} = require("jsdom");
const root = path.join(__dirname, "../homework-exporter");
const clone = value => structuredClone(value);
const turn = () => new Promise(resolve => setImmediate(resolve));
const host = "https://new-teacher-vip.xiaomawang.com";
const urlFor = id => `${host}/feedback/allHomeworks/edit-course4?homeworkId=${id}&subjectType=3`;
const meta = id => ({studentName: `示例学生${id}`, className: "模拟班", lessonName: "循环"});
function makeState(id) {
  return {id: `job-${id}`, status: "needs-manual", cursor: 1, running: false, processed: 2, total: 3, collected: 1, pendingManual: {itemId: "1", questionNumber: 6, questionTitle: "强化训练6", reason: "读取超时"}, items: [{itemId: "1", questionTitle: "强化训练6", status: "failed", reason: "读取超时"}], snapshot: {pageTitle: "作业详情", source: host, capturedAt: "2026-11-27T02:00:00Z", tables: [], warnings: [], detail: {detected: true, metadata: meta(id), summary: {}, attempts: [], warnings: [], bodyMarkdown: "模拟题目", questions: [{number: 6, title: "强化训练6", type: "编程题", requirement: "必做", codeBlocks: []}], sourceCodeBlocks: []}}};
}

function mockPanel(contexts, initial = 1, isGranted = true) {
  const events = {}, calls = [];
  const event = name => ({addListener: callback => {events[name] = callback;}});
  let active = initial;
  const chrome = {sidePanel: {}, windows: {getCurrent: async () => ({id: 9})},
    tabs: {onActivated: event("activated"), onUpdated: event("updated"), onRemoved: event("removed")},
    storage: {onChanged: event("storage")}, permissions: {contains: async () => isGranted, request: async () => false},
    runtime: {onMessage: event("message"), sendMessage: async message => {
      calls.push(clone(message));
      if (message.action === "context") return {ok: true, ...clone(contexts[active])};
      if (message.action === "draft") contexts[message.key].draft = {...contexts[message.key].draft, ...clone(message.paste ? {paste: message.paste} : {review: message.review})};
      if (message.action === "paste") {
        const context = contexts[message.key];
        assert.equal(context.state.id, message.jobId);
        context.state.snapshot.detail.sourceCodeBlocks = [{text: message.text, complete: true, sourceKind: "student", manual: true, questionNumber: 6, questionTitle: "强化训练6", method: "手动粘贴"}];
        Object.assign(context.state, {status: "complete", cursor: 3, processed: 3, pendingManual: null});
        return {ok: true, state: clone(context.state)};
      }
      return {ok: true};
    }}};
  function open() {
    const dom = new JSDOM(fs.readFileSync(path.join(root, "popup.html"), "utf8"), {url: "https://extension.test/popup.html", runScripts: "outside-only"});
    dom.window.chrome = chrome;
    dom.window.structuredClone = clone;
    for (const script of dom.window.document.querySelectorAll("script[src]")) {
      vm.runInContext(fs.readFileSync(path.join(root, script.getAttribute("src")), "utf8"), dom.getInternalVMContext());
    }
    return dom;
  }
  return {open, calls, activate: id => {active = id; events.activated({tabId: id, windowId: 9});}, events};
}
const context = id => ({page: {key: String(id), documentId: `doc-${id}`, tabId: id, url: urlFor(id), metadata: meta(id)}, state: id === 1 ? makeState(id) : null});
const controls = dom => id => dom.window.document.getElementById(id);

test("侧栏切出复制、切换学生、关闭重开后恢复相同题目草稿并写入 Markdown", async t => {
  const first = context(1), second = context(2);
  const panel = mockPanel({1: first, 2: second});
  const dom = panel.open(); t.after(() => dom.window.close());
  const find = controls(dom);
  await turn(); assert.ok(dom.window.document.body.classList.contains("sidebar"));
  assert.equal(find("sidebarRecovery").hidden, false);
  assert.match(find("sidebarQuestion").textContent, /第 6 题/);
  const code = "\n    int kept = 6;\n";
  find("sidebarCode").value = code;
  find("sidebarCode").dispatchEvent(new dom.window.Event("input"));
  find("sidebarComplete").click();
  dom.window.dispatchEvent(new dom.window.Event("blur"));
  dom.window.dispatchEvent(new dom.window.Event("focus"));
  await turn(); assert.equal(find("sidebarCode").value, code);
  panel.activate(2); await turn();
  assert.match(find("sidebarStudent").textContent, /学生2/);
  assert.equal(find("sidebarStage").textContent, "待机"); assert.equal(find("sidebarCode").value, "");
  assert.equal(panel.calls.filter(call => ["start", "scan"].includes(call.action)).length, 0);
  panel.activate(1); await turn(); assert.equal(find("sidebarCode").value, code); assert.equal(find("sidebarComplete").checked, true);
  dom.window.close();
  const reopened = panel.open(); t.after(() => reopened.window.close());
  const reopenedFind = controls(reopened);
  await turn(); assert.equal(reopenedFind("sidebarCode").value, code);
  reopenedFind("sidebarPaste").click(); await turn();
  assert.match(reopenedFind("markdown").value, /    int kept = 6;/);
  assert.equal(reopenedFind("sidebarRecovery").hidden, true);
  assert.equal(reopenedFind("downloadMd").disabled, true);
  reopenedFind("confirmed").click(); assert.equal(reopenedFind("downloadMd").disabled, false);
});

test("未授权的新标签保持待机，拒绝授权后不读取作业或扩大站点权限", async t => {
  const panel = mockPanel({1: {unavailable: true, hasUrl: false, tabId: 1}}, 1, false);
  const dom = panel.open(); t.after(() => dom.window.close());
  const find = controls(dom);
  await turn(); assert.equal(find("authorizeSidebar").hidden, false);
  find("authorizeSidebar").click(); await turn();
  assert.match(find("notice").textContent, /未授权/); assert.equal(find("scan").disabled, true);
  assert.ok(panel.calls.every(call => call.action === "context" || call.action === "status" && call.type === "homework-batch"));
});

test("后台锁定文档和学生，导航后保留检查点、仅原作业恢复并拒绝旧面板操作", async () => {
  const storage = {}, steps = [];
  let listener, click, opened, student = "1", documentId = "initial";
  const chrome = {sidePanel: {open: async args => { opened = args; }}, action: {onClicked: {addListener: callback => {click = callback;}}},
    runtime: {id: "test", getURL: file => `chrome-extension://test/${file}`, onMessage: {addListener: callback => {listener = callback;}}},
    storage: {session: {get: async key => ({[key]: clone(storage[key])}), set: async values => Object.assign(storage, clone(values))}},
    tabs: {query: async () => [{id: 1}], get: async () => ({id: 1, windowId: 9, url: urlFor(student)})},
    scripting: {executeScript: async task => {
      if (task.files) return [{documentId}];
      assert.deepEqual(Array.from(task.target.documentIds), [documentId]);
      if (!task.args) return [{result: {url: urlFor(student), metadata: meta(student), detected: true}}];
      const [method, , args] = task.args;
      if (method === "start") return [{result: {...makeState(student), cursor: 0, status: "ready", pendingManual: null}}];
      assert.equal(method, "advance"); steps.push(args[0].cursor);
      return [{result: {...makeState(student), cursor: args[0].cursor + 1, status: "interrupted", pendingManual: null}}];
    }}};
  vm.runInNewContext(fs.readFileSync(path.join(root, "sidebar-service.js"), "utf8"), {chrome, crypto: globalThis.crypto, TextEncoder, URL});
  const send = (action, extra = {}) => new Promise(resolve => listener({type: "homework-sidebar", windowId: 9, action, ...extra}, {id: "test", url: chrome.runtime.getURL("popup.html")}, resolve));
  click({windowId: 9}); assert.equal(opened.windowId, 9);
  const initial = await send("context");
  assert.equal(initial.ok, true, initial.error);
  const {page} = initial;
  const start = await send("start", page); assert.equal(start.ok, true, start.error);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(steps, [0]);
  student = "2"; documentId = "second";
  assert.equal((await send("context")).state, null);
  assert.equal((await send("paste", {...page, jobId: "job-1", itemId: "1", text: "wrong"})).ok, false);
  student = "1"; documentId = "restored";
  const loaded = await send("context");
  assert.equal(loaded.page.key, page.key); assert.equal(loaded.state.cursor, 1);
  assert.equal((await send("continue", {...loaded.page, jobId: loaded.state.id})).ok, true);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(steps, [0, 1]);
});
