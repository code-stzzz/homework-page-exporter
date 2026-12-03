(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.HomeworkReport = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const LABELS = {passed: "已通过", failed: "待订正", pending: "待提交", unassigned: "未分配", unknown: "待核对"};
  const text = value => String(value ?? "").replace(/\s+/g, " ").trim();
  const md = value => text(value).replace(/\\/g, "\\\\").replace(/[|`*_[\]<>#]/g, "\\$&");

  function build(snapshot, table, options) {
    const nameIndex = Number(options.nameIndex);
    const questionIndexes = [...new Set(options.questionIndexes.map(Number))].filter(index => index !== nameIndex && table.columns[index]);
    if (!table.columns[nameIndex]) throw new Error("请先选择学生姓名所在列。");
    if (!questionIndexes.length) throw new Error("请至少勾选一道题目所在列。");
    const selected = options.rowIndexes ? new Set(options.rowIndexes.map(Number)) : null;
    const students = table.rows.filter(row => !selected || selected.has(row.index)).map(row => {
      const counts = {passed: 0, failed: 0, pending: 0, unassigned: 0, unknown: 0};
      const questions = questionIndexes.map(index => {
        const cell = row.cells[index] || {};
        const status = Object.hasOwn(LABELS, cell.status) ? cell.status : "unknown";
        counts[status]++;
        return {columnIndex: index, title: table.columns[index].title, status, rawText: cell.text || "", evidence: cell.evidence || ""};
      });
      return {rowIndex: row.index, name: text(row.cells[nameIndex]?.text) || `第 ${row.index + 1} 行（姓名待核对）`, counts, assigned: counts.unknown ? null : counts.passed + counts.failed + counts.pending, submitted: counts.passed + counts.failed, questions};
    });
    if (!students.length) throw new Error("请至少保留一名学生。");
    return {schemaVersion: 1, pageTitle: snapshot.pageTitle, source: snapshot.source, capturedAt: snapshot.capturedAt, className: text(options.className), lessonName: text(options.lessonName), scope: text(options.scope) || "当前页面已加载的表格（范围未确认）", tableLabel: table.label, warnings: [...snapshot.warnings, ...table.warnings], students};
  }

  function markdown(report) {
    if (report.mode === "document") return report.bodyMarkdown;
    if (report.mode === "detail") return detailMarkdown(report);
    const when = new Date(report.capturedAt).toLocaleString("zh-CN", {timeZone: "Asia/Shanghai", hour12: false});
    const lines = ["# 学生作业页面采集", "", `- 班级：${md(report.className || "未填写")}`, `- 课次：${md(report.lessonName || "未填写")}`, `- 采集时间：${when}（北京时间）`, `- 页面标题：${md(report.pageTitle)}`, `- 来源页面：${md(report.source)}`, `- 采集范围：${md(report.scope)}`, `- 本次保留：${report.students.length} 名学生`, "", "> 这是页面采集记录。人数、列名及状态经老师核对后再用于作业反馈。", ""];
    if (report.lessonDate) lines.splice(3, 0, `- 作业日期：${md(report.lessonDate)}`);
    for (const warning of report.warnings) lines.push(`> ${md(warning)}`);
    lines.push("", "## 状态口径", "", "绿点＝已通过；红点＝已提交未通过（待订正）；灰点＝已分配未提交（待提交）；横杠＝未分配。", "应做＝已通过＋待订正＋待提交；已提交＝已通过＋待订正。基础、成长、挑战是题目层级，不能直接作为选做依据。", "有待核对状态时，应做总数留空；已提交数仅列已识别下限。", "", "## 学生汇总", "", "| 学生 | 应做 | 已提交 | 已通过 | 待订正 | 待提交 | 未分配 | 待核对 |", "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
    for (const student of report.students) {
      const c = student.counts;
      lines.push(`| ${md(student.name)} | ${student.assigned ?? "待核对"} | ${c.unknown ? "≥" : ""}${student.submitted} | ${c.passed} | ${c.failed} | ${c.pending} | ${c.unassigned} | ${c.unknown} |`);
    }
    lines.push("", "## 逐人逐题记录", "");
    for (const student of report.students) {
      lines.push(`### ${md(student.name)}`, "", "| 题目 | 状态 | 页面原文／识别依据 |", "| --- | --- | --- |");
      for (const question of student.questions) lines.push(`| ${md(question.title)} | ${LABELS[question.status]} | ${md([question.rawText, question.evidence].filter(Boolean).join(" / "))} |`);
      lines.push("");
    }
    return lines.join("\n").trimEnd() + "\n";
  }
  function buildDetail(snapshot, options = {}) {
    const detail = snapshot.detail;
    if (!detail?.bodyMarkdown?.trim()) throw new Error("没有读取到页面正文，请打开作业详情并展开内容后重试。");
    const meta = detail.metadata || {};
    const pick = key => text(options[key] !== undefined ? options[key] : meta[key]);
    return {schemaVersion: 2, mode: "detail", pageTitle: snapshot.pageTitle, source: snapshot.source, capturedAt: snapshot.capturedAt, studentName: pick("studentName"), className: pick("className"), lessonName: pick("lessonName"), lessonTime: pick("lessonTime"), submittedAt: pick("submittedAt"), scope: text(options.scope) || "当前学生作业详情中已加载的页面内容（范围未确认）", warnings: [...detail.warnings], summary: detail.summary || {}, attempts: detail.attempts || [], questions: detail.questions || [], sourceCodeBlocks: detail.sourceCodeBlocks || [], sourceCollection: detail.sourceCollection || null, bodyMarkdown: detail.bodyMarkdown};
  }
  function detailMarkdown(report) {
    const when = new Date(report.capturedAt).toLocaleString("zh-CN", {timeZone: "Asia/Shanghai", hour12: false});
    const lines = ["# 学生作业详情采集", "", `- 学生：${md(report.studentName || "未识别，请核对")}`, `- 班级：${md(report.className || "未填写")}`, `- 课次：${md(report.lessonName || "未识别，请核对")}`, `- 上课时间：${md(report.lessonTime || "未识别")}`, `- 提交时间：${md(report.submittedAt || "未识别")}`, `- 采集时间：${when}（北京时间）`, `- 来源页面：${md(report.source)}`, `- 页面标题：${md(report.pageTitle)}`, `- 采集范围：${md(report.scope)}`, "", "> 本文件记录页面上实际加载的内容。折叠、弹窗、图片中的内容可能未完整取得，请对照原网页核对。", ""];
    if (report.lessonDate) lines.splice(3, 0, `- 作业日期：${md(report.lessonDate)}`);
    for (const warning of report.warnings) lines.push(`> ${md(warning)}`);
    const summary = Object.entries({题目总数: report.summary.total, 答对: report.summary.correct, 答错: report.summary.wrong, 创作题: report.summary.creative}).filter(([, value]) => value);
    if (summary.length) lines.push("", "## 页面显示的统计", "", ...summary.map(([key, value]) => `- ${key}：${md(value)}`), "", "以上数字沿用页面原文，不据此推断个人题目分配或未显示的提交历史。");
    if (report.attempts.length) {
      lines.push("", "## 首次与最新答题结果", "");
      for (const attempt of report.attempts) lines.push(`- ${md(attempt.label)}：${attempt.items.map(item => `第 ${item.number} 题 ${item.status === "correct" ? "答对" : item.status === "incorrect" ? "答错" : "待核对"}`).join("；")}`);
    }
    if (report.sourceCollection) {
      const collection = report.sourceCollection;
      lines.push("", "## 自动源码读取结果", "", `- 发现源码入口：${collection.discovered} 个；本次处理范围：${collection.total} 个`, `- 自动已读取：${collection.success} 个；部分代码：${collection.partial} 个；手动补充：${collection.manual || 0} 个`, `- 运行结果：${md(collection.message)}`, "", "| 题目 | 读取状态 | 说明 |", "| --- | --- | --- |");
      if (collection.startedAt && collection.finishedAt) lines.splice(lines.length - 3, 0, `- 源码读取开始：${new Date(collection.startedAt).toLocaleString("zh-CN", {timeZone: "Asia/Shanghai", hour12: false})}（北京时间）`, `- 源码读取结束：${new Date(collection.finishedAt).toLocaleString("zh-CN", {timeZone: "Asia/Shanghai", hour12: false})}（北京时间）`);
      const status = {success: "已读取", partial: "部分代码", manual: "已手动补充", skipped: "已跳过", failed: "失败", stopped: "已停止", "not-read": "未读取", unavailable: "无对应入口"};
      for (const item of collection.items || []) lines.push(`| ${md(item.questionTitle)} | ${status[item.status] || "待核对"} | ${md([item.reason, item.autoReason ? "原自动读取结果：" + item.autoReason : ""].filter(Boolean).join("；"))} |`);
      lines.push("", "> 此表分别标记自动读取、手动补充与跳过，并保留原自动读取失败原因；老师手动补充的代码见后文。失败或未读取项不代表学生未提交；参考答案不会作为学生源码补齐。", "");
    }
    lines.push("", "## 页面内容", "", report.bodyMarkdown, "");
    if (report.sourceCodeBlocks?.length) {
      lines.push("## 已打开弹窗中的源码", "", "> 源码来源与题目归属应对照页面核对；答案解析／参考代码不代表学生提交。", "");
      for (const [index, block] of report.sourceCodeBlocks.entries()) {
        const kind = block.sourceKind === "student" ? "学生提交源码" : block.sourceKind === "reference" ? "答案解析／参考代码" : "来源待核对的代码";
        const question = block.questionNumber ? `第 ${block.questionNumber} 题${block.questionTitle ? " · " + block.questionTitle : ""}` : "题目未确认";
        const code = String(block.text || "");
        const fence = "`".repeat(Math.max(3, ...(code.match(/`+/g) || []).map(run => run.length + 1)));
        const language = /^[\w+#-]*$/.test(block.language || "") ? block.language || "" : "";
        lines.push(`### ${md(question)} · ${kind} ${index + 1}`, "", `- 弹窗标题：${md(block.dialogTitle)}`, `- 读取方式：${md(block.method)}`, `- 完整性：${block.manual ? (block.complete ? "老师已核对所粘贴代码完整" : "老师手动粘贴，尚未确认完整") : (block.complete ? "已取得文本容器或编辑器的完整值，仍请对照原页面核对" : "可能只有当前显示的部分代码，尚未确认完整")}`, ...(block.manual && block.collectedAt ? [`- 手动补充时间：${md(block.collectedAt)}`] : []), `- 题目对应依据：${md(block.association || "待核对")}`, "", fence + language, code, fence, "");
      }
    }
    return lines.join("\n");
  }
  function filename(report, suffix = "md") {
    const date = new Date(report.capturedAt).toLocaleDateString("sv-SE", {timeZone: "Asia/Shanghai"});
    return `${date}-${report.className || "当前班级"}${report.mode === "detail" ? "-" + (report.studentName || "当前学生") : ""}-${report.lessonName || "作业页面"}`.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").slice(0, 110).replace(/[. ]+$/g, "") + `.${suffix}`;
  }
  return {build, buildDetail, markdown, detailMarkdown, filename, LABELS};
});
