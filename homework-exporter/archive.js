(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.HomeworkArchive = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const DAY = 86400000;
  const PERIOD = 30 * DAY;
  const KEY = "homeworkArchiveV1";
  const clone = value => JSON.parse(JSON.stringify(value));
  const clean = value => String(value ?? "").replace(/\s+/g, " ").trim();
  const md = value => clean(value).replace(/\\/g, "\\\\").replace(/[|`*_[\]<>#]/g, "\\$&");
  function day(value) {
    const input = clean(value);
    const match = input.match(/^(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})(?:日|\b)/);
    if (!match) return "";
    const date = `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
    const parsed = new Date(date + "T00:00:00Z");
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : "";
  }
  function dateOf(value) {
    const stamp = new Date(value).getTime();
    return Number.isFinite(stamp) ? new Date(stamp).toLocaleDateString("sv-SE", {timeZone: "Asia/Shanghai"}) : "";
  }
  function suggestedDate(report) { return day(report.lessonDate) || day(report.lessonTime) || dateOf(report.capturedAt); }
  function initial(now) { return {version: 1, records: [], autoCleanup: true, lastCleanupAt: now, lastRemoved: 0}; }
  function load(value, now) {
    if (!value) return initial(now);
    if (value.version !== 1 || !Array.isArray(value.records)) throw new Error("采集档案格式不受当前版本支持，已保留原数据。");
    if (!Number.isFinite(value.lastCleanupAt)) throw new Error("清理时间记录异常，已保留原数据。");
    return clone(value);
  }
  function expired(record, now) { return Number.isFinite(record.savedAt) && now - record.savedAt >= PERIOD; }
  function cleanup(state, now, force = false) {
    if (!force && (!state.autoCleanup || now - state.lastCleanupAt < PERIOD)) return {state, removed: 0, ran: false};
    const next = clone(state);
    next.records = next.records.filter(record => !expired(record, now));
    const removed = state.records.length - next.records.length;
    next.lastCleanupAt = now; next.lastRemoved = removed;
    return {state: next, removed, ran: true};
  }
  function canonical(value) {
    if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
    if (value && typeof value === "object") return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
    return JSON.stringify(value);
  }
  function validateReport(report) {
    if (!report || typeof report !== "object" || typeof report.capturedAt !== "string" || !Number.isFinite(new Date(report.capturedAt).getTime())) throw new Error("记录缺少有效采集时间。");
    for (const key of ["warnings", "questions", "attempts", "sourceCodeBlocks"]) if (report[key] !== undefined && !Array.isArray(report[key])) throw new Error("记录字段格式无效：" + key);
    if (["detail", "document"].includes(report.mode)) {
      if (typeof report.bodyMarkdown !== "string" || !report.bodyMarkdown.trim()) throw new Error("详情记录没有正文。");
    } else if (!Array.isArray(report.students) || !report.students.length || !report.students.every(student => student && Array.isArray(student.questions) && student.counts)) throw new Error("不是可识别的作业详情或班级表格 JSON。");
  }
  function add(state, report, classification, now, id) {
    validateReport(report);
    const className = clean(classification.className || report.className);
    const lessonDate = day(classification.lessonDate || suggestedDate(report));
    if (!className || /^(未填写|未识别|当前班级|未知班级)$/.test(className)) throw new Error("请填写班级后再保存到采集档案。");
    if (!lessonDate) throw new Error("请填写有效的作业／上课日期。");
    const data = clone({warnings: [], summary: {}, attempts: [], questions: [], ...report, className, lessonDate});
    const duplicate = state.records.find(record => record.className === className && record.lessonDate === lessonDate && canonical(record.report) === canonical(data));
    if (duplicate) return {state, duplicate: true, record: duplicate};
    if (!id || state.records.some(record => record.id === id)) throw new Error("记录编号冲突，请重试。");
    const record = {id, className, lessonDate, lessonName: clean(data.lessonName) || "课次未填写", studentName: clean(data.studentName), mode: data.mode || "table", capturedAt: data.capturedAt, savedAt: now, report: data};
    return {state: {...state, records: [...state.records, record]}, duplicate: false, record};
  }
  function filter(records, options = {}) {
    return records.filter(record => (!options.className || record.className === options.className) && (!options.from || record.lessonDate >= options.from) && (!options.to || record.lessonDate <= options.to))
      .sort((a, b) => b.lessonDate.localeCompare(a.lessonDate) || a.className.localeCompare(b.className, "zh-CN") || a.lessonName.localeCompare(b.lessonName, "zh-CN") || new Date(a.capturedAt) - new Date(b.capturedAt) || a.id.localeCompare(b.id));
  }
  function groups(records) {
    const result = [];
    for (const record of filter(records)) {
      let group = result.find(item => item.lessonDate === record.lessonDate && item.className === record.className);
      if (!group) { group = {lessonDate: record.lessonDate, className: record.className, records: []}; result.push(group); }
      group.records.push(record);
    }
    return result;
  }
  // Shift headings outside code fences only; C++ preprocessor lines stay untouched.
  function nestMarkdown(content) {
    let fence = null;
    return content.split("\n").map(line => {
      const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
      if (marker) {
        if (!fence) fence = marker[1];
        else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = null;
        return line;
      }
      return fence ? line : line.replace(/^(#{1,6}) /, (_, hashes) => "#".repeat(Math.min(6, hashes.length + 3)) + " ");
    }).join("\n");
  }
  function markdown(records, renderReport, now) {
    if (!records.length) throw new Error("当前筛选范围没有记录。");
    const lines = ["# 作业采集汇总", "", `- 导出时间：${new Date(now).toLocaleString("zh-CN", {timeZone: "Asia/Shanghai", hour12: false})}（北京时间）`, `- 采集记录：${records.length} 份`, "", "> 按作业日期与班级整理，每份采集分别保留。多次采集不直接相加；同名学生不自动合并，也不据记录数量认定全班齐全。", ""];
    let previousDate = "";
    for (const group of groups(records)) {
      if (previousDate !== group.lessonDate) { lines.push(`## ${group.lessonDate}`, ""); previousDate = group.lessonDate; }
      lines.push(`### 班级：${md(group.className)}`, "");
      for (const [index, record] of group.records.entries()) {
        lines.push(`#### ${md(record.lessonName)} · ${md(record.studentName || (record.mode === "table" ? "班级表格" : "页面记录"))} · 记录 ${index + 1}`, "", nestMarkdown(renderReport(record.report)), "");
      }
    }
    return lines.join("\n").trimEnd() + "\n";
  }
  function backup(records, now) { return {format: "homework-archive", version: 1, exportedAt: new Date(now).toISOString(), records: clone(records)}; }
  function parseImport(content, filename, overrides, now) {
    if (/\.json$/i.test(filename)) {
      let value;
      try { value = JSON.parse(content); } catch { throw new Error(`${filename}：JSON 格式无效。`); }
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${filename}：不是支持的作业 JSON 对象。`);
      if (value.format === "homework-archive") {
        if (value.version !== 1 || !Array.isArray(value.records)) throw new Error(`${filename}：档案备份版本不支持。`);
        return value.records.map(record => ({report: record.report, className: clean(overrides.className) || record.className, lessonDate: overrides.lessonDate || record.lessonDate}));
      }
      return [{report: value, className: clean(overrides.className) || value.className, lessonDate: overrides.lessonDate || suggestedDate(value)}];
    }
    if (!/\.md$/i.test(filename) || !content.trim()) throw new Error(`${filename}：请选择非空的 Markdown 或 JSON 文件。`);
    if (/^# 作业采集汇总\s*$/m.test(content)) throw new Error(`${filename}：汇总 MD 是阅读格式，恢复多日期、多班级档案请导入汇总时导出的 JSON 备份。`);
    const field = label => content.match(new RegExp("^- " + label + "[：:]\\s*(.*)$", "m"))?.[1]?.trim().replace(/\\([\\|`*_[\]<>#])/g, "$1") || "";
    const stamp = field("采集时间").match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    const capturedAt = stamp ? `${stamp[1]}-${stamp[2].padStart(2,"0")}-${stamp[3].padStart(2,"0")}T${stamp[4].padStart(2,"0")}:${stamp[5]}:${stamp[6] || "00"}+08:00` : new Date(now).toISOString();
    const report = {schemaVersion: 3, mode: "document", className: field("班级"), lessonName: field("课次"), studentName: field("学生"), lessonTime: field("上课时间"), capturedAt, source: field("来源页面"), bodyMarkdown: content, importedFilename: filename};
    const className = clean(overrides.className) || (report.className === "未填写" ? "" : report.className);
    return [{report, className, lessonDate: overrides.lessonDate || day(field("作业日期")) || suggestedDate(report)}];
  }
  return {DAY, PERIOD, KEY, day, dateOf, suggestedDate, initial, load, expired, cleanup, add, filter, groups, markdown, backup, parseImport, nestMarkdown};
});
