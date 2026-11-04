const test = require("node:test");
const assert = require("node:assert/strict");
const {JSDOM} = require("jsdom");
const {extractDocument, colorStatus, textStatus, safeSource} = require("../homework-exporter/extractor.js");
const Report = require("../homework-exporter/report.js");

function extract(html) {
  const dom = new JSDOM(html, {url: "https://school.example/homework?token=secret#access_token=secret"});
  const snapshot = extractDocument(dom.window.document);
  dom.window.close();
  return snapshot;
}
const dot = color => `<span class="dot" style="display:inline-block;width:8px;height:8px;background:${color};border-radius:50%"></span>`;

test("四态分配矩阵与跨行、跨列表头保留正确，未知不当作未提交", () => {
  const snapshot = extract(`<title>课后题完成情况</title><table><thead>
    <tr><th rowspan="2">学生姓名</th><th colspan="3">基础</th><th>挑战</th></tr>
    <tr><th><span title="完整题目名称">截断…</span></th><th>B题</th><th>C题</th><th>D题</th></tr>
    </thead><tbody>
    <tr><td>示例甲</td><td>${dot("#67c23a")}</td><td>${dot("#f56c6c")}</td><td>${dot("#909399")}</td><td>－</td></tr>
    <tr><td>示例乙</td><td>已通过</td><td title="已提交未通过"></td><td></td><td>—</td></tr>
    </tbody></table>`);
  assert.equal(snapshot.source, "https://school.example/homework");
  const table = snapshot.tables[0];
  assert.equal(table.nameIndex, 0);
  assert.equal(table.columns[1].title, "基础 / 完整题目名称");
  assert.deepEqual(table.rows[0].cells.slice(1).map(cell => cell.status), ["passed", "failed", "pending", "unassigned"]);
  assert.equal(table.rows[1].cells[3].status, "unknown");
  const report = Report.build(snapshot, table, {nameIndex: 0, questionIndexes: [1, 2, 3, 4]});
  assert.equal(report.students[0].assigned, 3);
  assert.equal(report.students[0].submitted, 2);
  assert.equal(report.students[1].assigned, null);
  assert.match(Report.markdown(report), /示例乙 \| 待核对 \| ≥2/);
});

test("Element 表格的分离表头、表体可合并，隐藏行和固定列克隆不重复统计", () => {
  const snapshot = extract(`<div class="el-table">
    <div class="el-table__header-wrapper"><table><thead><tr><th>学生</th><th>题目A</th><th>完成率</th></tr></thead></table></div>
    <div class="el-table__body-wrapper"><table><tbody><tr><td>同学甲</td><td>已通过</td><td>100%</td></tr><tr style="display:none"><td>隐藏学生</td><td>未提交</td><td>0%</td></tr></tbody></table></div>
    <div class="el-table__fixed"><table><tbody><tr><td>同学甲</td><td>已通过</td></tr></tbody></table></div>
    </div>`);
  assert.equal(snapshot.tables.length, 1);
  assert.equal(snapshot.tables[0].rows.length, 1);
  assert.deepEqual(snapshot.tables[0].suggestedQuestions, [1]);
});

test("普通灰色单元格背景不是灰点；空白与已提交均不推断为已通过", () => {
  const snapshot = extract(`<table><tr><th>姓名</th><th>题目</th><th>题目2</th></tr><tr><td>学生甲</td><td style="background:#aaa">已提交</td><td></td></tr></table>`);
  assert.deepEqual(snapshot.tables[0].rows[0].cells.slice(1).map(c => c.status), ["unknown", "unknown"]);
  assert.equal(textStatus("未完成"), null);
});

test("矛盾文字或多色圆点保留待核对状态", () => {
  const snapshot = extract(`<table><tr><th>姓名</th><th>A</th><th>B</th></tr><tr><td>学生甲</td><td title="未通过">已通过</td><td>${dot("#67c23a")}${dot("#f56c6c")}</td></tr></table>`);
  assert.deepEqual(snapshot.tables[0].rows[0].cells.slice(1).map(c => c.status), ["unknown", "unknown"]);
});

test("隐藏子元素与整块状态容器的灰背景不作为作业状态", () => {
  const snapshot = extract(`<table><tr><th>姓名</th><th>A</th><th>B</th></tr><tr><td>学生甲</td><td><span hidden>已通过</span></td><td><div class="status" style="width:200px;height:40px;background:#aaa"></div></td></tr></table>`);
  assert.deepEqual(snapshot.tables[0].rows[0].cells.slice(1).map(c => c.status), ["unknown", "unknown"]);
});

test("ARIA 表格支持已加载行，虚拟表格和 iframe 有范围提示", () => {
  const snapshot = extract(`<div role="grid" aria-rowcount="99"><div role="row"><div role="columnheader">姓名</div><div role="columnheader">题目</div></div><div role="row"><div role="gridcell">甲</div><div role="gridcell" aria-label="待提交"></div></div></div><iframe></iframe>`);
  assert.equal(snapshot.tables[0].rows[0].cells[1].status, "pending");
  assert.match(snapshot.tables[0].warnings.join(""), /虚拟表格/);
  assert.match(snapshot.warnings.join(""), /iframe/);
});

test("颜色阈值不把透明色、蓝色和黑色当成完成状态", () => {
  assert.equal(colorStatus("rgba(120,120,120,0)"), null);
  assert.equal(colorStatus("rgb(64,158,255)"), null);
  assert.equal(colorStatus("#000"), null);
  assert.equal(colorStatus("#aaa"), "pending");
  assert.equal(textStatus("未分配给该学生"), "unassigned");
  assert.equal(safeSource("https://example.com/a?key=x#private"), "https://example.com/a");
});

test("超过500行时显式说明截断，不伪装完整采集", () => {
  const snapshot = extract(`<table><tr><th>姓名</th><th>题目</th></tr>${Array.from({length: 501}, (_, n) => `<tr><td>学生${n}</td><td>已通过</td></tr>`).join("")}</table>`);
  assert.equal(snapshot.tables[0].rows.length, 500);
  assert.match(snapshot.tables[0].warnings.join(""), /500/);
});

test("老师选择的学生与题目决定导出范围；重复题名不合并，Markdown特殊字符正确转义", () => {
  const snapshot = extract(`<table><tr><th>姓名</th><th>A|题</th><th>A|题</th></tr><tr><td>甲&lt;script&gt;</td><td>已通过</td><td>未提交</td></tr><tr><td>乙</td><td>未通过</td><td>－</td></tr></table>`);
  const report = Report.build(snapshot, snapshot.tables[0], {nameIndex: 0, questionIndexes: [1, 2, 2], rowIndexes: [0], className: "班/级", lessonName: "课:*"});
  assert.equal(report.students.length, 1);
  assert.equal(report.students[0].questions.length, 2);
  assert.match(Report.markdown(report), /A\\\|题/);
  assert.match(Report.markdown(report), /甲\\<script\\>/);
  assert.doesNotMatch(Report.filename(report), /[<>:"/\\|?*]/);
  assert.throws(() => Report.build(snapshot, snapshot.tables[0], {nameIndex: -1, questionIndexes: [1]}), /姓名/);
  assert.throws(() => Report.build(snapshot, snapshot.tables[0], {nameIndex: 0, questionIndexes: []}), /题目/);
  assert.throws(() => Report.build(snapshot, snapshot.tables[0], {nameIndex: 0, questionIndexes: [1], rowIndexes: []}), /学生/);
});
