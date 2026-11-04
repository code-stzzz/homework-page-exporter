/* Read-only, local DOM-to-Markdown capture for individual homework detail pages. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.HomeworkDetails = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const flat = value => String(value ?? "").replace(/\s+/g, " ").trim();
  const escape = value => String(value).replace(/\\/g, "\\\\").replace(/[\[\]`*_<>|]/g, "\\$&");
  const SKIP = "script,style,template,noscript,svg,canvas,nav,aside,[role='navigation']";
  const CODE = "pre,.hljs,.CodeMirror-code,.ace_text-layer,.view-lines,.cm-content,[class*='language-']";
  const UI = /^(展开|收起|保存|返回|查看源码|历史答题记录)$/;
  const FIELDS = {
    studentName: ["学生姓名", "学员姓名"], className: ["所属班级", "班级名称"],
    lessonName: ["课节名称", "课次名称", "课程名称"], lessonTime: ["上课时间"], submittedAt: ["提交时间"]
  };
  const STATS = {total: ["题目总数"], correct: ["答对"], wrong: ["答错"], creative: ["创作题"]};
  const ALL_LABELS = [...Object.values(FIELDS).flat(), ...Object.values(STATS).flat()];

  function extractDocument(doc) {
    const win = doc.defaultView;
    const cache = new WeakMap();
    const textCache = new WeakMap();
    const warnings = [];
    function visible(node) {
      if (!node || node.nodeType !== 1) return true;
      if (cache.has(node)) return cache.get(node);
      const style = win.getComputedStyle(node);
      const result = !node.hidden && node.getAttribute("aria-hidden") !== "true" && !["none"].includes(style.display) && !["hidden", "collapse"].includes(style.visibility) && (!node.parentElement || visible(node.parentElement));
      cache.set(node, result);
      return result;
    }
    function rawText(node) {
      if (node.nodeType === 3) return node.nodeValue;
      if (node.nodeType !== 1 || !visible(node) || node.matches(SKIP)) return "";
      if (textCache.has(node)) return textCache.get(node);
      const value = [...node.childNodes].map(rawText).join(node.matches("pre,code") ? "" : " ");
      textCache.set(node, value);
      return value;
    }
    const body = doc.body;
    if (!body) return {detected: false, bodyMarkdown: "", metadata: {}, summary: {}, questions: [], attempts: [], warnings: ["页面没有可读取的正文。"]};
    const elements = [...body.querySelectorAll("*")].filter(node => visible(node) && !node.closest("pre,code,script,style,textarea,nav,aside"));
    const nodes = elements.filter(node => flat(rawText(node)).length < 240);
    const studentLabel = nodes.find(node => /^学生姓名|^学员姓名/.test(flat(rawText(node))));
    let root = doc.querySelector("main,[role='main'],.app-main") || body;
    if (studentLabel) {
      for (let node = studentLabel; node && node !== body; node = node.parentElement) {
        if (/作业具体内容|首次答题结果|最新答题结果/.test(rawText(node))) { root = node; break; }
      }
    }
    const rootText = flat(rawText(root));
    const detected = /学生姓名|学员姓名/.test(rootText) && /作业具体内容|首次答题结果|最新答题结果/.test(rootText);
    const labels = nodes.filter(node => root.contains(node));
    function field(aliases) {
      for (const alias of aliases) {
        const candidates = labels.filter(node => flat(rawText(node)).startsWith(alias)).sort((a, b) => rawText(a).length - rawText(b).length);
        for (const node of candidates) {
          let value = flat(rawText(node)).slice(alias.length).replace(/^\s*[:：]\s*/, "").trim();
          if (!value) {
            const next = node.nextElementSibling;
            if (next && visible(next)) value = flat(rawText(next));
            if (!value && node.parentElement) value = flat(rawText(node.parentElement)).slice(alias.length).replace(/^\s*[:：]\s*/, "").trim();
          }
          for (const label of ALL_LABELS) {
            const at = value.indexOf(label);
            if (at >= 0) value = value.slice(0, at).trim();
          }
          if (value && value.length < 180) return value;
        }
      }
      return "";
    }
    const metadata = Object.fromEntries(Object.entries(FIELDS).map(([key, aliases]) => [key, field(aliases)]));
    if (!metadata.lessonName) {
      const title = labels.find(node => /^第\s*\d+\s*[课节][\s\-—:：]/.test(flat(rawText(node))) && flat(rawText(node)).length < 100);
      metadata.lessonName = title ? flat(rawText(title)) : "";
    }
    const summary = Object.fromEntries(Object.entries(STATS).map(([key, aliases]) => {
      const value = field(aliases);
      return [key, /^\d+$/.test(value) ? value : ""];
    }));
    function resultColor(node) {
      const evidence = [node.getAttribute("title"), node.getAttribute("aria-label"), node.getAttribute("data-status")].filter(Boolean).join(" ");
      if (/未通过|答错|错误/.test(evidence)) return "incorrect";
      if (/答对|正确|已通过/.test(evidence)) return "correct";
      const color = win.getComputedStyle(node).backgroundColor;
      const values = color.match(/[\d.]+/g)?.map(Number) || [];
      const [r, g, b, alpha = 1] = values;
      if (alpha < .5) return "unknown";
      if (g > 65 && g > r * 1.18 && g > b * 1.12) return "correct";
      if (r > 100 && r > g * 1.28 && r > b * 1.2) return "incorrect";
      return "unknown";
    }
    const attempts = [];
    for (const label of ["首次答题结果", "最新答题结果"]) {
      const anchor = labels.filter(node => flat(rawText(node)) === label).sort((a, b) => a.childElementCount - b.childElementCount)[0];
      if (!anchor) continue;
      let row = anchor.parentElement;
      for (let i = 0; row && i < 3; i++, row = row.parentElement) {
        if (flat(rawText(row)).length > 200 || flat(rawText(row)).includes(label === "首次答题结果" ? "最新答题结果" : "首次答题结果")) break;
        const numbered = [...row.querySelectorAll("*")].filter(node => visible(node) && /^\d+$/.test(flat(rawText(node))) && ![...node.children].some(child => /^\d+$/.test(flat(rawText(child)))));
        if (!numbered.length) continue;
        attempts.push({label, items: numbered.map(node => {
          let status = resultColor(node);
          if (status === "unknown" && node.parentElement !== row) status = resultColor(node.parentElement);
          return {number: Number(flat(rawText(node))), status, evidence: "页面顶部对应题号的结果标记；首次与最新分别保留"};
        })});
        break;
      }
    }

    const titlePattern = /^(?:强化训练|基础训练|拓展训练|随堂练习|课后练习|题目|练习)\s*\d+/;
    const titleAnchors = labels.filter(node => titlePattern.test(flat(rawText(node))) && ![...node.children].some(child => titlePattern.test(flat(rawText(child)))));
    const cardSelector = "article,section,li,[data-question-id],[data-task-id],.question-item,.homework-item,[class*='questionItem'],[class*='homeworkItem'],[class*='question-detail']";
    const typePattern = /单选题|多选题|判断题|填空题|编程题|简答题|创作题/;
    const candidates = [...root.querySelectorAll(cardSelector)].filter(node => visible(node) && typePattern.test(flat(rawText(node))) && (titleAnchors.some(anchor => node.contains(anchor)) || node.hasAttribute("data-question-id") || node.hasAttribute("data-task-id")));
    let cards = candidates.filter(node => !candidates.some(other => other !== node && node.contains(other)));
    if (!cards.length) {
      for (const anchor of titleAnchors) {
        for (let node = anchor.parentElement; node && node !== root; node = node.parentElement) {
          const count = titleAnchors.filter(title => node.contains(title)).length;
          if (count > 1) break;
          const content = flat(rawText(node));
          if (typePattern.test(content) && content.length > flat(rawText(anchor)).length + 24 && node.querySelector("p,pre,textarea,img,[role='radio'],input[type='radio'],.ql-editor")) { cards.push(node); break; }
        }
      }
    }
    cards = [...new Set(cards)].filter(node => !cards.some(other => other !== node && other.contains(node)));
    const order = new Map([...root.querySelectorAll("*")].map((node, index) => [node, index]));
    cards.sort((a, b) => order.get(a) - order.get(b));

    function codeText(node) {
      const lineSelector = ".view-line,.ace_line,.CodeMirror-line,.cm-line";
      const lines = [...node.querySelectorAll(lineSelector)].filter(visible);
      if (lines.length) return lines.map(line => line.textContent.replace(/\u00a0/g, " ")).join("\n");
      // textContent, unlike innerText, preserves adjacent syntax highlighting spans.
      function contents(item) {
        if (item.nodeType === 3) return item.nodeValue;
        if (item.nodeType !== 1 || !visible(item)) return "";
        if (item.tagName === "BR") return "\n";
        const value = [...item.childNodes].map(contents).join("");
        return value + (item !== node && item.matches("div,p") ? "\n" : "");
      }
      return contents(node).replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ").replace(/^\n+|\n+$/g, "");
    }
    function language(node) {
      const hint = String(node.className || "") + " " + String(node.querySelector("code")?.className || "");
      const match = hint.match(/(?:language|lang)-([\w+#-]+)/);
      return match ? (/^(c\+\+|cpp|cplusplus)$/i.test(match[1]) ? "cpp" : match[1]) : "";
    }
    function fenced(code, lang) {
      const runs = code.match(/`+/g) || [];
      const fence = "`".repeat(Math.max(3, ...runs.map(run => run.length + 1)));
      return `\n\n${fence}${lang}\n${code}\n${fence}\n\n`;
    }
    const questions = cards.map((node, i) => {
      const content = flat(rawText(node));
      const titleNode = titleAnchors.find(anchor => node.contains(anchor));
      const title = titleNode ? flat(rawText(titleNode)).replace(/查看源码.*$/, "").trim() : `第 ${i + 1} 题`;
      const number = Number(content.match(/^\s*(\d+)\s*[.、．]/)?.[1] || title.match(/(\d+)/)?.[1]) || i + 1;
      const codeNodes = [...node.querySelectorAll(CODE)].filter(code => visible(code) && !code.parentElement?.closest(CODE));
      return {number, title, type: content.match(typePattern)?.[0] || "未识别题型", requirement: /必做/.test(content.slice(0, 100)) ? "必做" : "未标注", codeBlocks: codeNodes.map(code => {
        let context = "页面代码（归属待核对）";
        for (let parent = code.parentElement; parent && node.contains(parent); parent = parent.parentElement) {
          const prefix = flat(rawText(parent)).split(flat(rawText(code)))[0];
          const label = prefix.match(/答案解析|参考答案|标准答案|提交代码|学生代码/g)?.at(-1);
          if (label) { context = /提交代码|学生代码/.test(label) ? "页面标注的学生提交代码" : "答案解析／参考代码"; break; }
          if (parent === node) break;
        }
        return {language: language(code), text: codeText(code), context};
      }), imageCount: [...node.querySelectorAll("img")].filter(visible).length, selectedOptions: [...node.querySelectorAll("input[type='radio']:checked,input[type='checkbox']:checked,[role='radio'][aria-checked='true']")].filter(visible).map(input => flat(rawText(input.closest("label") || input.parentElement))), initialResult: attempts.find(row => row.label === "首次答题结果")?.items.find(item => item.number === number)?.status || "unknown", latestResult: attempts.find(row => row.label === "最新答题结果")?.items.find(item => item.number === number)?.status || "unknown"};
    });
    const cardMap = new Map(cards.map((node, i) => [node, questions[i]]));
    function render(node, headings = true) {
      if (node.nodeType === 3) return escape(node.nodeValue.replace(/\s+/g, " "));
      if (node.nodeType !== 1 || !visible(node) || node.matches(SKIP)) return "";
      const tag = node.tagName;
      if (["BUTTON", "IFRAME"].includes(tag) || ((tag === "A" || node.childElementCount === 0) && UI.test(flat(rawText(node))))) return "";
      if (node.matches(CODE)) return fenced(codeText(node), language(node));
      if (tag === "CODE") {
        const value = codeText(node); const fence = "`".repeat(Math.max(1, ...(value.match(/`+/g) || []).map(run => run.length + 1)));
        return `${fence} ${value} ${fence}`;
      }
      if (tag === "BR") return "\n";
      if (tag === "IMG") return `\n\n[图片：${escape(node.alt || "无文字说明")}；图片内容未转为文字]\n\n`;
      if (tag === "INPUT") {
        if (!["radio", "checkbox"].includes(node.type)) return "";
        return node.checked ? " ☑ " : " ☐ ";
      }
      if (tag === "TEXTAREA") return node.value.trim() ? `\n\n${escape(node.value)}\n\n` : "";
      const contents = [...node.childNodes].map(child => render(child, headings)).join("");
      if (node.matches("[role='radio'],[role='checkbox']") && !node.querySelector("input")) return `\n${node.getAttribute("aria-checked") === "true" ? "☑" : "☐"} ${contents}\n`;
      const card = cardMap.get(node);
      if (card && headings) return `\n\n### 第 ${card.number} 题 · ${escape(card.title)}\n\n${contents}\n\n`;
      if (/^H[1-6]$/.test(tag)) return `\n\n${"#".repeat(Math.max(3, Number(tag[1])))} ${contents.trim()}\n\n`;
      if (tag === "LI") return `\n- ${contents.trim()}\n`;
      if (["P", "DIV", "SECTION", "ARTICLE", "UL", "OL", "TABLE", "TR", "BLOCKQUOTE", "HEADER", "FOOTER", "LABEL"].includes(tag) || node.getAttribute("role") === "radio") return `\n${contents}\n`;
      if (["TD", "TH"].includes(tag)) return `${contents} | `;
      if (tag === "STRONG" || tag === "B") return `**${contents}**`;
      return contents;
    }
    // Never collapse whitespace globally: it would corrupt C++ indentation and literals.
    const normalize = value => value.replace(/^\n+|\n+$/g, "");
    for (const [node, question] of cardMap) question.contentMarkdown = normalize(render(node, false));
    const bodyMarkdown = normalize(render(root));
    const imageCount = [...root.querySelectorAll("img")].filter(visible).length;
    if (!cards.length) warnings.push("没有可靠识别逐题边界，已保留页面正文；请在 Markdown 预览中核对题目是否齐全。");
    if (imageCount) warnings.push(`页面含 ${imageCount} 张已显示图片；仅保留图片说明，不进行 OCR，也不下载图片。图片中的题面或代码需要另行补充。`);
    const collapsed = [...root.querySelectorAll("a,button,span,div")].filter(node => visible(node) && (node.getAttribute("aria-expanded") === "false" || (!node.childElementCount && flat(rawText(node)) === "展开"))).length;
    if (collapsed) warnings.push("页面仍有折叠区域。请手动展开题目、答案或源码后重新读取，插件不会代为点击。");
    if (root.querySelector("iframe")) warnings.push("内嵌 iframe 内容未读取；若源码在内嵌编辑器中，请在对应网页打开并采集。");
    if (root.querySelector("canvas")) warnings.push("页面存在 Canvas 绘制内容，不能直接按文字导出。");
    warnings.push("仅记录当前页面已加载的可见内容；历史答题记录、查看源码弹窗等需手动打开后重新读取。顶部首次与最新结果分别记录，不推断未显示的提交历史。");
    return {detected, metadata, summary, attempts, questions, imageCount, bodyMarkdown, warnings};
  }
  return {extractDocument};
});
