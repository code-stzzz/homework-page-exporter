const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Archive = require("../homework-exporter/archive.js");
const folder = path.join(__dirname, "../homework-exporter");
const baseTime = Date.parse("2026-11-03T02:00:00Z");
const turn = () => new Promise(resolve => setImmediate(resolve));
const copy = value => JSON.parse(JSON.stringify(value));
function worker(data = {}, start = baseTime) {
  let clock = start, serial = 0;
  const events = {}, alarms = new Map();
  const event = name => ({addListener: handler => { events[name] = handler; }});
  const chrome = {
    storage: {local: {get: async key => { await turn(); return {[key]: data[key] === undefined ? undefined : copy(data[key])}; }, set: async value => { await turn(); Object.assign(data, copy(value)); }, setAccessLevel: async () => {}}},
    alarms: {get: async name => alarms.get(name), create: async (name, value) => {alarms.set(name, {scheduledTime: value.when});}, clear: async name => alarms.delete(name), onAlarm: event("alarm")},
    runtime: {id: "test", getURL: name => "chrome-extension://test/" + name, onMessage: event("message"), onInstalled: event("install"), onStartup: event("startup")}
  };
  const context = vm.createContext({chrome, console, TextEncoder, crypto: {randomUUID: () => `id-${++serial}`}, Date: class extends Date {static now() {return clock;}}});
  context.importScripts = name => vm.runInContext(fs.readFileSync(path.join(folder, name), "utf8"), context);
  vm.runInContext(fs.readFileSync(path.join(folder, "background.js"), "utf8"), context);
  const send = (action, extra = {}, sender = {id: "test", url: "chrome-extension://test/library.html"}) => new Promise(resolve => events.message({type: "homework-archive", action, ...extra}, sender, resolve));
  return {send, data, alarms, events, setClock: value => {clock = value;}};
}
function report(student) {return {mode: "detail", className: "A班", lessonName: "本课", capturedAt: "2026-11-03T01:00:00Z", bodyMarkdown: `学生 ${student}`, studentName: student};}

test("多窗口同时保存由后台串行处理，记录不互相覆盖", async () => {
  const service = worker();
  const results = await Promise.all([service.send("save", {report: report("甲"), classification: {lessonDate: "2026-10-24"}}), service.send("save", {report: report("乙"), classification: {lessonDate: "2026-10-24"}})]);
  assert.ok(results.every(result => result.ok));
  const listed = await service.send("list");
  assert.equal(listed.state.records.length, 2);
  assert.equal((await service.send("save", {report: report("甲"), classification: {lessonDate: "2026-10-24"}})).duplicate, true);
});

test("30天闹钟清理、浏览器重启恢复闹钟与关闭自动清理", async () => {
  const service = worker();
  await service.send("save", {report: report("甲"), classification: {lessonDate: "2026-10-24"}});
  assert.equal(service.alarms.get("homework-archive-cleanup").scheduledTime, baseTime + Archive.PERIOD);
  service.setClock(baseTime + Archive.PERIOD);
  service.events.alarm({name: "homework-archive-cleanup"});
  assert.equal((await service.send("list")).state.records.length, 0);
  const restarted = worker(service.data, baseTime + Archive.PERIOD + 1000);
  await restarted.send("list");
  assert.equal(restarted.alarms.size, 1);
  await restarted.send("settings", {enabled: false}); assert.equal(restarted.alarms.size, 0);
  await restarted.send("settings", {enabled: true});
  assert.equal(restarted.alarms.get("homework-archive-cleanup").scheduledTime, baseTime + 2 * Archive.PERIOD + 1000);
});

test("一批导入中有坏文件不部分提交；网页脚本不能访问档案", async () => {
  const service = worker(); await service.send("list");
  const result = await service.send("import", {files: [{name: "good.json", content: JSON.stringify(report("甲"))}, {name: "bad.json", content: "{"}], overrides: {lessonDate: "2026-10-24"}});
  assert.equal(result.ok, false);
  assert.equal((await service.send("list")).state.records.length, 0);
  const denied = await service.send("list", {}, {id: "test", url: "https://school.example/homework"});
  assert.equal(denied.ok, false);
});

test("超过档案容量时明确失败，已有记录不会被挤掉或静默删除", async () => {
  const service = worker();
  await service.send("save", {report: report("甲"), classification: {lessonDate: "2026-10-24"}});
  const result = await service.send("save", {report: {...report("乙"), bodyMarkdown: "x".repeat(8 * 1024 * 1024)}, classification: {lessonDate: "2026-10-24"}});
  assert.equal(result.ok, false); assert.match(result.error, /容量/);
  assert.equal((await service.send("list")).state.records.length, 1);
});

test("独立手动窗口可归档，伪装的网页路径和其他扩展仍不能访问", async () => {
  const service = worker();
  const saved = await service.send("save", {report: report("手动补充"), classification: {lessonDate: "2026-11-10"}}, {id: "test", url: "chrome-extension://test/popup.html#manual=fixture"});
  assert.equal(saved.ok, true);
  for (const sender of [{id: "test", url: "https://school.example/popup.html#manual=fixture"}, {id: "other", url: "chrome-extension://test/popup.html#manual=fixture"}]) assert.equal((await service.send("list", {}, sender)).ok, false);
});
