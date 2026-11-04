const test = require("node:test");
const assert = require("node:assert/strict");
const {JSDOM} = require("jsdom");
const Details = require("../homework-exporter/detail-extractor.js");
const Tables = require("../homework-exporter/extractor.js");
const Report = require("../homework-exporter/report.js");
const dot = (number, color) => `<span style="background:${color};width:20px;height:20px;border-radius:50%">${number}</span>`;
const code = '#include <iostream>\nusing namespace std;\nint main() {\n    int n;\n    cin >> n;\n    if (n % 2 != 0 && n > 10) {\n        cout << "Yes";\n    }\n}';
const htmlCode = code.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function extract(html) {
  const dom = new JSDOM(html, {url: "https://new-teacher-vip.xiaomawang.com/feedback/allHomeworks/edit-course4?homeworkId=42&subjectType=3"});
  const snapshot = {...Tables.extractDocument(dom.window.document), detail: Details.extractDocument(dom.window.document)};
  dom.window.close();
  return snapshot;
}
function page() {
  return `<aside>不应收录的导航</aside><main>
    <h1>第13课-分支结构（三）</h1>
    <div><span>学生姓名</span><span>示例学生甲</span></div>
    <div><span>上课时间</span><span>2026-10-24 星期六 15:30 - 18:12</span></div>
    <div><span>所属班级</span><span>演示班级</span></div>
    <div><span>提交时间</span><span>2026-10-24 17:49</span></div>
    <div><span>题目总数</span><span>6</span></div><div><span>答对</span><span>4</span></div><div><span>答错</span><span>0</span></div><div><span>创作题</span><span>2</span></div>
    <div><span>首次答题结果</span>${[1,2,3,4,5,6].map(n => dot(n, n === 3 ? "#f56c6c" : "#67c23a")).join("")}</div>
    <div><span>最新答题结果</span>${[1,2,3,4,5,6].map(n => dot(n, "#67c23a")).join("")}</div>
    <h2>作业具体内容</h2>
    <article class="question-item"><header>1. <span>必做</span> <span>单选题</span> <span>强化训练1</span></header>
      <p>判断一个数是否能被3整除又是偶数。</p><a>展开</a><div hidden>未展开的答案，不应收录</div></article>
    <article class="question-item"><header>2. <span>必做</span> <span>单选题</span> <span>强化训练2</span></header>
      <p>观察下列代码，找出语法错误的地方有几处？</p><pre><code class="language-cpp">if (a &gt; 0 &amp;&amp; b &gt; 0);\n    cout &lt;&lt; "Success"</code></pre>
      <label><input type="radio" disabled name="q2">A. 0处</label><label><input type="radio" disabled checked name="q2">B. 2处</label>
      <p>答题情况：B <a>历史答题记录</a></p><p>答案：B</p><p>答案解析：if 语句后多写了分号，输出语句缺少分号。</p><a>收起</a></article>
    <article class="question-item"><header>3. <span>必做</span> <span>单选题</span> <span>强化训练3</span></header><p>判断身高是否处于指定范围。</p></article>
    <article class="question-item"><header>4. <span>必做</span> <span>单选题</span> <span>强化训练4</span></header><p>选择正确的程序分支。</p></article>
    <article class="question-item"><header>5. <span>必做</span> <span>编程题</span> <span>强化训练5</span> <a>查看源码</a></header>
      <p>输入一个正整数n，判断是否是大于10的奇数。</p><div>提交次数 1 正确次数 1 正确率 100%</div>
      <section><p>答案解析：</p><pre><code class="language-cpp">${htmlCode}</code></pre></section>
      <p>老师点评</p><textarea>边界条件判断正确。</textarea><button>保存</button></article>
    <article class="question-item"><header>6. <span>编程题</span> <span>强化训练6</span></header><p>根据年龄和门票状态判断是否允许进入。</p><div><p>学生代码：</p><pre><code>int age = 18;\ncout &lt;&lt; age;</code></pre></div></article>
    <div>作业总评</div><textarea>本课已经掌握基本分支判断。</textarea>
    <input type="password" value="never-export"><input type="text" value="never-export-login">
    </main>`;
}

test("截图布局：非表格详情能提取元信息、六道题与页面统计", () => {
  const snapshot = extract(page());
  assert.equal(snapshot.tables.length, 0);
  const detail = snapshot.detail;
  assert.equal(detail.detected, true);
  assert.equal(detail.metadata.studentName, "示例学生甲");
  assert.equal(detail.metadata.className, "演示班级");
  assert.equal(detail.metadata.lessonName, "第13课-分支结构（三）");
  assert.match(detail.metadata.lessonTime, /15:30/);
  assert.equal(detail.metadata.submittedAt, "2026-10-24 17:49");
  assert.deepEqual(detail.summary, {total: "6", correct: "4", wrong: "0", creative: "2"});
  assert.equal(detail.questions.length, 6);
  assert.equal(detail.questions[5].requirement, "未标注");
});

test("首次错题与最新结果分别保留，不把答案解析的代码称为学生提交", () => {
  const detail = extract(page()).detail;
  assert.equal(detail.questions[2].initialResult, "incorrect");
  assert.equal(detail.questions[2].latestResult, "correct");
  assert.equal(detail.questions[4].codeBlocks[0].context, "答案解析／参考代码");
  assert.equal(detail.questions[5].codeBlocks[0].context, "页面标注的学生提交代码");
});

test("C++原文保持换行、缩进、比较符和逻辑运算符，题面代码也保留", () => {
  const snapshot = extract(page());
  assert.equal(snapshot.detail.questions[4].codeBlocks[0].text, code);
  const md = Report.markdown(Report.buildDetail(snapshot));
  assert.ok(md.includes("```cpp\n" + code + "\n```"));
  assert.match(md, /if \(a > 0 && b > 0\);/);
  assert.match(md, /答案解析：if 语句后多写了分号/);
  assert.match(md, /边界条件判断正确/);
  assert.match(md, /本课已经掌握基本分支判断/);
  assert.match(md, /首次答题结果：.*第 3 题 答错/);
  assert.match(md, /最新答题结果：.*第 3 题 答对/);
  assert.doesNotMatch(md, /never-export|不应收录的导航|未展开的答案/);
  assert.equal(snapshot.detail.questions[1].selectedOptions[0], "B. 2处");
  assert.match(md, /☑ B\. 2处/);
});

test("没有可靠逐题边界时保底输出正文，不再要求必须有table", () => {
  const snapshot = extract(`<main><h1>作业详情</h1><div>学生姓名：示例乙</div><div>作业具体内容</div><p>题面正文与一段解析。</p><pre>if (x &lt; 3) {\n    x++;\n}</pre></main>`);
  assert.equal(snapshot.detail.questions.length, 0);
  const report = Report.buildDetail(snapshot);
  assert.match(Report.markdown(report), /题面正文与一段解析/);
  assert.match(report.warnings.join(""), /没有可靠识别逐题边界/);
});

test("图片不伪装成已提取代码，折叠与iframe明确提示", () => {
  const snapshot = extract(`<main><p>学生姓名：示例丙</p><p>作业具体内容</p><p>题目正文</p><img alt="代码截图" src="https://example.com/private.png?token=secret"><a aria-expanded="false">展开</a><div hidden>隐藏解析</div><iframe></iframe></main>`);
  const md = Report.markdown(Report.buildDetail(snapshot));
  assert.match(md, /图片内容未转为文字/);
  assert.match(md, /不进行 OCR/);
  assert.match(md, /折叠区域/);
  assert.match(md, /iframe/);
  assert.doesNotMatch(md, /token=secret|隐藏解析/);
});

test("高亮span与编辑器行正确拼接，代码中的反引号不破坏fence", () => {
  const snapshot = extract(`<main><pre><code class="language-cpp"><span>cout</span><span> &lt;&lt; </span><span>"\x60\x60\x60";</span></code></pre><div class="view-lines"><div class="view-line"><span>int x = 1;</span></div><div class="view-line"><span>    x++;</span></div></div><div role="radio" aria-checked="true">C. 选项C</div></main>`);
  assert.match(snapshot.detail.bodyMarkdown, /````cpp\ncout << "```";\n````/);
  assert.match(snapshot.detail.bodyMarkdown, /int x = 1;\n    x\+\+;/);
  assert.match(snapshot.detail.bodyMarkdown, /☑ C\. 选项C/);
});

test("教师可补填核对信息，导出名包含学生且移除非法路径字符", () => {
  const snapshot = extract(page());
  const report = Report.buildDetail(snapshot, {studentName: "核对后/学生", className: "某班", scope: "单个学生本课6题，已展开"});
  assert.match(Report.filename(report), /核对后_学生/);
  assert.equal(report.scope, "单个学生本课6题，已展开");
  assert.equal(report.questions.length, 6);
  assert.doesNotMatch(report.source, /homeworkId/);
});
