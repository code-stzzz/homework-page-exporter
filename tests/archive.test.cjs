const test = require("node:test");
const assert = require("node:assert/strict");
const Archive = require("../homework-exporter/archive.js");
const Report = require("../homework-exporter/report.js");
const now = Date.parse("2026-11-03T02:00:00Z");
const report = (extra = {}) => ({mode: "detail", capturedAt: "2026-11-03T01:00:00Z", studentName: "示例甲", className: "A班", lessonTime: "2026-10-24 星期六 15:30", lessonName: "分支结构", warnings: [], summary: {}, attempts: [], questions: [], bodyMarkdown: '### 题目\n\n```cpp\n#include <iostream>\n    cout << "## literal";\n```', ...extra});

test("分类使用作业日期，时区为北京时间，不用采集日期覆盖上课日期", () => {
  assert.equal(Archive.suggestedDate(report()), "2026-10-24");
  assert.equal(Archive.suggestedDate(report({lessonTime: "", capturedAt: "2026-11-03T17:30:00Z"})), "2026-11-04");
  assert.equal(Archive.day("2026年10月24日"), "2026-10-24");
  assert.equal(Archive.day("2026-02-30"), "");
  assert.equal(Archive.day("2028-02-29"), "2028-02-29");
  assert.throws(() => Archive.add(Archive.initial(now), report({className: ""}), {}, now, "a"), /班级/);
  assert.throws(() => Archive.add(Archive.initial(now), report(), {lessonDate: "2026-02-30"}, now, "a"), /日期/);
});

test("相同采集不重复添加，不同学生、不同班级与新采集均保留", () => {
  let state = Archive.add(Archive.initial(now), report(), {}, now, "a").state;
  const duplicate = Archive.add(state, report(), {}, now + 1, "b");
  assert.equal(duplicate.duplicate, true); assert.equal(duplicate.state.records.length, 1);
  state = Archive.add(state, report({studentName: "示例乙"}), {}, now, "b").state;
  state = Archive.add(state, report({className: "B班"}), {}, now, "c").state;
  state = Archive.add(state, report({capturedAt: "2026-11-03T01:10:00Z"}), {}, now, "d").state;
  assert.equal(state.records.length, 4);
  assert.equal(Archive.filter(state.records, {className: "A班", from: "2026-10-24", to: "2026-10-24"}).length, 3);
  assert.equal(Archive.groups(state.records).length, 2);
});

test("汇总按日期与班级分类，保留各次采集且不破坏代码fence", () => {
  let state = Archive.add(Archive.initial(now), report({className: "B班"}), {lessonDate: "2026-10-24"}, now, "a").state;
  state = Archive.add(state, report({className: "A班", studentName: "<img>"}), {lessonDate: "2026-11-01"}, now, "b").state;
  const content = Archive.markdown(state.records, Report.markdown, now);
  assert.ok(content.indexOf("## 2026-11-01") < content.indexOf("## 2026-10-24"));
  assert.match(content, /### 班级：A班/);
  assert.match(content, /采集记录：2 份/);
  assert.ok(content.includes('```cpp\n#include <iostream>\n    cout << "## literal";\n```'));
  assert.match(content, /\\<img\\>/);
  assert.throws(() => Archive.markdown([], Report.markdown, now), /没有记录/);
});

test("每30天检查一次，恰满30天过期，29天记录与今日导入旧作业均保留", () => {
  let state = Archive.initial(now - Archive.PERIOD);
  state = Archive.add(state, report(), {}, now - Archive.PERIOD, "old").state;
  state = Archive.add(state, report({studentName: "29天"}), {}, now - 29 * Archive.DAY, "recent").state;
  state = Archive.add(state, report({studentName: "旧作业新导入"}), {lessonDate: "2025-01-01"}, now, "new").state;
  assert.equal(Archive.cleanup(state, now - 1).ran, false);
  const result = Archive.cleanup(state, now);
  assert.equal(result.ran, true); assert.equal(result.removed, 1);
  assert.deepEqual(result.state.records.map(item => item.id), ["recent", "new"]);
  assert.equal(result.state.lastCleanupAt, now);
  assert.equal(state.records.length, 3);
  state.autoCleanup = false;
  assert.equal(Archive.cleanup(state, now).ran, false);
  assert.equal(Archive.cleanup(state, now, true).removed, 1);
});

test("Markdown旧文件导入可恢复班级与上课日期，正文代码不改写；缺班级需补填", () => {
  const md = Report.markdown(report());
  const [item] = Archive.parseImport(md, "old.md", {}, now);
  assert.equal(item.className, "A班"); assert.equal(item.lessonDate, "2026-10-24");
  assert.equal(item.report.bodyMarkdown, md);
  const state = Archive.add(Archive.initial(now), item.report, item, now, "a").state;
  assert.equal(state.records[0].savedAt, now);
  const [missing] = Archive.parseImport("# 学生作业\n- 班级：未填写\n- 上课时间：2026-10-24", "old.md", {}, now);
  assert.throws(() => Archive.add(state, missing.report, missing, now, "b"), /班级/);
  const [overridden] = Archive.parseImport(md, "old.md", {className: "补填班级", lessonDate: "2026-10-25"}, now);
  assert.equal(overridden.className, "补填班级"); assert.equal(overridden.lessonDate, "2026-10-25");
});

test("JSON单份与全档案备份可导入，未知版本与损坏数据不静默丢弃", () => {
  const state = Archive.add(Archive.initial(now), report(), {}, now, "a").state;
  const items = Archive.parseImport(JSON.stringify(Archive.backup(state.records, now)), "backup.json", {}, now);
  const restored = Archive.add(Archive.initial(now), items[0].report, items[0], now + Archive.DAY, "restored").state;
  assert.equal(restored.records[0].savedAt, now + Archive.DAY);
  assert.deepEqual(restored.records[0].report, state.records[0].report);
  assert.equal(Archive.parseImport(JSON.stringify(report()), "one.json", {}, now).length, 1);
  assert.throws(() => Archive.parseImport("{", "bad.json", {}, now), /JSON/);
  assert.throws(() => Archive.parseImport("null", "null.json", {}, now), /作业 JSON/);
  assert.throws(() => Archive.parseImport(Archive.markdown(state.records, Report.markdown, now), "summary.md", {}, now), /阅读格式/);
  assert.throws(() => Archive.load({version: 2, records: []}, now), /保留原数据/);
  assert.throws(() => Archive.add(state, {capturedAt: null, mode: "detail", bodyMarkdown: "x"}, {}, now, "bad"), /采集时间/);
});
