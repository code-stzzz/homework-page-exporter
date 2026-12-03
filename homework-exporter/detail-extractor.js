/* Read-only, local DOM-to-Markdown capture for individual homework detail pages. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.HomeworkDetails = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const flat = value => String(value ?? "").replace(/\s+/g, " ").trim();
  function hasSourceText(value) {
    const text = String(value ?? "").replace(/\p{Default_Ignorable_Code_Point}/gu, "").trim();
    return Boolean(text) && !/^(?:加载中|正在加载|loading|暂无源码|暂无代码|暂无提交|未提交|无代码)[.。…\s!！]*$/i.test(text);
  }
  const escape = value => String(value).replace(/\\/g, "\\\\").replace(/[\[\]`*_<>|]/g, "\\$&");
  const SKIP = "script,style,template,noscript,svg,canvas,nav,aside,[role='navigation']";
  const CODE = "pre,.hljs,.CodeMirror,.CodeMirror-code,.ace_editor,.ace_text-layer,.monaco-editor,.view-lines,.cm-content,.ql-code-block-container,.code-block,.source-code,.sourceCode,.code-content,[data-code-block],[class*='language-']";
  const EDITOR = ".CodeMirror,.ace_editor,.monaco-editor,.cm-editor";
  const DIALOG = "[role='dialog'],dialog[open],.el-dialog__wrapper,.el-dialog,.el-message-box,.ant-modal,.ivu-modal,.v-dialog,.layui-layer";
  const UI = /^(展开|收起|保存|返回|查看源码|历史答题记录)$/;
  const FIELDS = {
    studentName: ["学生姓名", "学员姓名"], className: ["所属班级", "班级名称"],
    lessonName: ["课节名称", "课次名称", "课程名称"], lessonTime: ["上课时间"], submittedAt: ["提交时间"]
  };
  const STATS = {total: ["题目总数"], correct: ["答对"], wrong: ["答错"], creative: ["创作题"]};
  const ALL_LABELS = [...Object.values(FIELDS).flat(), ...Object.values(STATS).flat()];

  function extractDocument(doc, options = {}) {
    const win = doc.defaultView;
    const cache = new WeakMap();
    const textCache = new WeakMap();
    const warnings = [];
    function visible(node) {
      if (!node || node.nodeType !== 1) return true;
      if (cache.has(node)) return cache.get(node);
      const style = node.ownerDocument.defaultView.getComputedStyle(node);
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
    function pathOf(node) {
      const parts = [];
      for (let el = node; el?.nodeType === 1; el = el.parentElement) {
        const peers = el.parentElement ? [...el.parentElement.children].filter(peer => peer.tagName === el.tagName) : [el];
        parts.unshift(el.tagName.toLowerCase() + ":nth-of-type(" + (peers.indexOf(el) + 1) + ")");
      }
      return parts.join(">");
    }
    const editorValues = new Map((Array.isArray(options.editors) ? options.editors : []).filter(item => typeof item.path === "string" && typeof item.text === "string" && hasSourceText(item.text)).map(item => [item.path, item]));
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
    // Vue/React often mount source dialogs directly below body, outside the page root.
    const dialogs = [...body.querySelectorAll(DIALOG)].filter(node => visible(node) && !node.parentElement?.closest(DIALOG));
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
      const titles = labels.map(node => flat(rawText(node))).filter(text => /^第\s*\d+\s*[课节][\s\-—:：]/.test(text))
        .map(text => text.split(/\s返\s*回(?:\s|$)|\s(?:学生|学员)姓名|\s上课时间|\s所属班级/)[0].trim())
        .filter(text => text.length < 100);
      metadata.lessonName = titles.sort((a, b) => a.length - b.length)[0] || "";
    }
    if (options.metadataOnly) return {metadata, detected};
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
      const inlineLabel = labels.find(node => flat([...node.childNodes].filter(child => child.nodeType === 3).map(rawText).join(" ")) === label && node.childElementCount);
      let row = anchor?.parentElement || inlineLabel;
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

    const titlePattern = /^(?:进阶训练|强化训练|基础训练|拓展训练|随堂练习|课后练习|课后选择|题目|练习)\s*\d+/;
    const titleAnchors = labels.filter(node => titlePattern.test(flat(rawText(node))) && ![...node.children].some(child => titlePattern.test(flat(rawText(child)))));
    const cardSelector = "article,section,li,[data-question-id],[data-task-id],.question-item,.homework-item,[class*='questionItem'],[class*='homeworkItem'],[class*='question-detail']";
    const typePattern = /单选题|多选题|判断题|填空题|编程题|简答题|创作题|组合题/;
    const numberedPrefix = /^\s*(\d{1,3})\s*[.、．]\s*((?:非必做|必做|选做|选学|拓展)\s*)?(单选题|多选题|判断题|填空题|编程题|简答题|创作题|组合题)(?:\s*[-－—]\s*(?:有序|无序))?/;
    const numbered = node => flat(rawText(node)).match(numberedPrefix);
    const typedHeaders = elements.filter(node => {
      if (!root.contains(node) || node.closest(DIALOG)) return false;
      const match = numbered(node);
      return match && ![...node.children].some(child => numbered(child)?.[1] === match[1]);
    });
    const headers = new Map();
    for (const header of typedHeaders) {
      const match = numbered(header);
      let card = header;
      for (let ancestor = header.parentElement; ancestor && ancestor !== root; ancestor = ancestor.parentElement) {
        if (numbered(ancestor)?.[1] !== match[1] || /作业总评|作业总评价/.test(rawText(ancestor))
          || typedHeaders.some(other => other !== header && ancestor.contains(other))) break;
        card = ancestor;
      }
      if (!headers.has(card)) headers.set(card, {match, header});
    }
    const candidates = [...root.querySelectorAll(cardSelector)].filter(node => visible(node) && typePattern.test(flat(rawText(node))) && (titleAnchors.some(anchor => node.contains(anchor)) || node.hasAttribute("data-question-id") || node.hasAttribute("data-task-id")));
    let cards = [...headers.keys(), ...candidates.filter(node => ![...headers.keys()].some(card => card.contains(node) || node.contains(card)) && !candidates.some(other => other !== node && node.contains(other)))];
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
    function questionHeader(card, i) {
      const observed = headers.get(card);
      const anchor = titleAnchors.find(node => card.contains(node));
      const match = observed?.match || numbered(card);
      const number = Number(match?.[1] || flat(rawText(card)).match(/^\s*(\d+)\s*[.、．]/)?.[1] || (anchor && flat(rawText(anchor)).match(/(\d+)/)?.[1])) || i + 1;
      const headerTitle = observed && flat(rawText(observed.header)).slice(match[0].length).split(/查看源码|提交次数|答案解析/)[0].trim();
      const title = (anchor ? flat(rawText(anchor)).split("查看源码")[0].trim() : headerTitle) || `第 ${number} 题`;
      return {number, title, numberVerified: Boolean(match || /^\s*\d+\s*[.、．]/.test(flat(rawText(card))))};
    }
    const questionHeaders = new Map(cards.map((card, i) => [card, questionHeader(card, i)]));
    const sourceLinks = [...root.querySelectorAll("a,button,span")].filter(node => visible(node) && !node.closest(DIALOG) && flat(rawText(node)) === "查看源码");
    const sourceTargets = sourceLinks.filter(node => !sourceLinks.some(other => other !== node && node.contains(other))).map(node => {
      const card = cards.find(card => card.contains(node));
      const header = questionHeaders.get(card);
      const title = header?.title || "题目未确认";
      const number = header?.numberVerified ? header.number : null;
      return {path: pathOf(node), questionNumber: number, questionTitle: title};
    });

    function codeText(node) {
      const loaded = editorValues.get(pathOf(node));
      if (loaded?.text) return loaded.text;
      if (node.tagName === "TEXTAREA") return node.value.replace(/\r\n?/g, "\n");
      const lineSelector = ".view-line,.ace_line,.CodeMirror-line,.cm-line,.ql-code-block";
      const lines = [...node.querySelectorAll(lineSelector)].filter(visible);
      if (lines.length) return lines.map(line => line.textContent.replace(/\u00a0/g, " ")).join("\n");
      // textContent, unlike innerText, preserves adjacent syntax highlighting spans.
      function contents(item) {
        if (item.nodeType === 3) return item.nodeValue;
        if (item.nodeType !== 1 || !visible(item)) return "";
        if (item.tagName === "BR") return "\n";
        if (item.tagName === "TEXTAREA") return item.value;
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
      const {number, title, numberVerified} = questionHeaders.get(node);
      const requirementText = content.slice(0, 100);
      const submission = content.match(/提交次数\s*[:：]?\s*(\d+)/);
      const correct = content.match(/正确次数\s*[:：]?\s*(\d+)/);
      const historyRate = content.match(/正确率\s*[:：]?\s*(\d+(?:\.\d+)?\s*%)/);
      const attemptStatus = label => {
        const matches = attempts.find(row => row.label === label)?.items.filter(item => item.number === number);
        return matches?.length === 1 ? matches[0].status : "unknown";
      };
      const codeNodes = [...node.querySelectorAll(CODE)].filter(code => visible(code) && !code.parentElement?.closest(CODE));
      return {number, title, numberVerified, type: numbered(node)?.[3] || content.match(typePattern)?.[0] || "未识别题型",
        requirement: /非必做|选做|选学/.test(requirementText) ? "选做" : /必做/.test(requirementText) ? "必做" : "未标注",
        submissionCount: submission ? Number(submission[1]) : null, correctSubmissionCount: correct ? Number(correct[1]) : null,
        historicalCorrectRate: historyRate?.[1] || null, codeBlocks: codeNodes.map(code => {
        let context = "页面代码（归属待核对）";
        for (let parent = code.parentElement; parent && node.contains(parent); parent = parent.parentElement) {
          const prefix = flat(rawText(parent)).split(flat(rawText(code)))[0];
          const label = prefix.match(/答案解析|参考答案|标准答案|提交代码|学生代码/g)?.at(-1);
          if (label) { context = /提交代码|学生代码/.test(label) ? "页面标注的学生提交代码" : "答案解析／参考代码"; break; }
          if (parent === node) break;
        }
        return {language: language(code), text: codeText(code), context};
      }), imageCount: [...node.querySelectorAll("img")].filter(visible).length, selectedOptions: [...node.querySelectorAll("input[type='radio']:checked,input[type='checkbox']:checked,[role='radio'][aria-checked='true']")].filter(visible).map(input => flat(rawText(input.closest("label") || input.parentElement))), initialResult: attemptStatus("首次答题结果"), latestResult: attemptStatus("最新答题结果")};
    });
    const cardMap = new Map(cards.map((node, i) => [node, questions[i]]));
    const expandTargets = [];
    for (const [card, question] of cardMap) {
      if (!question.numberVerified) continue;
      const controls = [...card.querySelectorAll("a,button,span,[role='button']")]
        .filter(node => visible(node) && flat(rawText(node)) === "展开" && !dialogs.some(dialog => dialog.contains(node)));
      for (const control of controls.filter(node => !controls.some(other => other !== node && node.contains(other)))) {
        expandTargets.push({path: pathOf(control), questionNumber: question.number});
      }
    }
    const sourceCodeBlocks = [];
    for (const [dialogIndex, dialog] of dialogs.entries()) {
      const titleNode = dialog.querySelector(".el-dialog__title,.el-message-box__title,.ant-modal-title,.ivu-modal-header,[role='heading'],h1,h2,h3");
      const labelledBy = (dialog.getAttribute("aria-labelledby") || "").split(/\s+/).map(id => doc.getElementById(id)).filter(Boolean);
      const label = dialog.getAttribute("aria-label") || labelledBy.map(rawText).join(" ");
      const leadingLabel = [...dialog.childNodes].map(node => node.nodeType === 3 || !node.matches?.(CODE) ? flat(rawText(node)) : "")
        .find(value => /^(?:查看源码|学生源码|学生代码|提交代码|查看参考答案|参考答案|答案解析)(?:$|\s*(?:[·：:]|第\s*\d+\s*题))/.test(value) && value.length < 90);
      const title = flat(titleNode ? rawText(titleNode) : label || leadingLabel).slice(0, 160);
      const sourceKind = /参考|解析|标准答案/.test(title) ? "reference" : /源码|学生代码|提交代码/.test(title) ? "student" : "unknown";
      const explicitNumber = Number(title.match(/第\s*(\d+)\s*题/)?.[1]) || null;
      const matches = questions.filter(question => explicitNumber ? question.number === explicitNumber : title.includes(question.title));
      const matched = matches.length === 1 ? matches[0] : null;
      const controls = [...dialog.querySelectorAll("button,span,div,[role='status']")].filter(node => visible(node) && !node.closest(CODE))
        .map(node => flat(rawText(node)));
      const submissionViewer = controls.some(text => /^版本\s*\d+$/.test(text))
        && controls.some(text => /^(?:已通过|未通过|通过部分|编译错误|运行错误|答案错误|超时|未完成)$/.test(text));
      let found = 0;
      function collect(container, framePath = "", depth = 0) {
        const selectors = [CODE, EDITOR, "code", "textarea"].join(",");
        const candidates = [...container.querySelectorAll(selectors)].filter(node => visible(node)
          && !node.matches(".ace_text-input,.CodeMirror textarea,.monaco-editor textarea")
          && (node.matches(EDITOR) || !node.querySelector(EDITOR)));
        const blocks = candidates.filter(node => !candidates.some(other => other !== node && other.contains(node)));
        for (const node of blocks) {
          const model = editorValues.get(framePath + pathOf(node));
          const text = model?.text || codeText(node);
          if (!hasSourceText(text)) continue;
          if (node.tagName === "TEXTAREA" && !/源码|代码/.test(title) && !(submissionViewer && node.readOnly)) continue;
          const virtual = node.matches(EDITOR + ",.CodeMirror-code,.ace_text-layer,.view-lines,.cm-content");
          const complete = model ? model.complete !== false : !virtual;
          const clipped = text.length > 500000;
          sourceCodeBlocks.push({text: text.slice(0, 500000), language: language(node) || (/#include\s*<|\b(?:cout|cin)\s*(?:<<|>>)/.test(text) ? "cpp" : ""),
            sourceKind, dialogTitle: title || "未标注标题的代码弹窗", dialogIndex, explicitNumber, submissionViewer,
            questionNumber: matched?.number || null, questionTitle: matched?.title || "", association: matched ? "弹窗标题对应题目" : "题目未确认，请老师选择",
            method: model?.kind || (virtual ? "编辑器当前已渲染的行" : node.tagName === "TEXTAREA" ? "源码文本框完整值" : "页面文本代码容器"), complete: complete && !clipped});
          found++;
        }
        for (const frame of container.querySelectorAll("iframe")) {
          if (!visible(frame)) continue;
          if (depth >= 2) { warnings.push("源码窗口内嵌层级超过2层，未继续读取。"); continue; }
          try {
            if (frame.contentDocument?.body) collect(frame.contentDocument.body, framePath + pathOf(frame) + "::", depth + 1);
            else warnings.push("源码窗口含无法访问的 iframe，未取得其中源码；请打开独立源码页或复制文本补充。");
          } catch { warnings.push("源码 iframe 不允许当前页面读取，未尝试越过访问限制。"); }
        }
      }
      collect(dialog);
      if (!found && /源码|学生代码|提交代码/.test(title)) warnings.push("检测到已打开的源码窗口，但没有取得文本代码。可能仍在加载、使用图片或特殊编辑器；请勿把答案解析当作学生源码。");
    }
    if (sourceCodeBlocks.some(block => !block.complete)) warnings.push("部分源码仅取得编辑器当前显示行或达到文本上限，尚未确认完整，请对照源码弹窗检查。");
    if (sourceCodeBlocks.some(block => !block.questionNumber)) warnings.push("源码弹窗未明确标注所属题目。请选择对应题目，或保持“题目未确认”；不会自动猜测归属。");
    if (options.editorReadFailed && dialogs.length) warnings.push("未能调用编辑器的完整文本读取功能，已使用页面文本回退，请核对源码完整性。");
    function render(node, headings = true) {
      if (node.nodeType === 3) return escape(node.nodeValue.replace(/\s+/g, " "));
      if (node.nodeType !== 1 || !visible(node) || node.matches(SKIP)) return "";
      if (dialogs.includes(node)) return "";
      const tag = node.tagName;
      if (["BUTTON", "IFRAME"].includes(tag) || ((tag === "A" || node.childElementCount === 0) && UI.test(flat(rawText(node))))) return "";
      if (node.matches(CODE)) return fenced(codeText(node), language(node));
      if (tag === "CODE") {
        const value = codeText(node);
        if (value.includes("\n")) return fenced(value, language(node));
        const fence = "`".repeat(Math.max(1, ...(value.match(/`+/g) || []).map(run => run.length + 1)));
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
    const bodyMarkdown = normalize(render(root)) || (sourceCodeBlocks.length ? "作业正文未读取到；以下仅保留当前已打开源码窗口的文本，请核对学生与课次。" : "");
    const imageCount = [...root.querySelectorAll("img")].filter(visible).length;
    if (!cards.length) warnings.push("没有可靠识别逐题边界，已保留页面正文；请在 Markdown 预览中核对题目是否齐全。");
    if (imageCount) warnings.push(`页面含 ${imageCount} 张已显示图片；仅保留图片说明，不进行 OCR，也不下载图片。图片中的题面或代码需要另行补充。`);
    const collapsed = [...root.querySelectorAll("a,button,span,div")].filter(node => visible(node) && (node.getAttribute("aria-expanded") === "false" || (!node.childElementCount && flat(rawText(node)) === "展开"))).length;
    if (collapsed) warnings.push("页面仍有折叠区域。请手动展开题目、答案或源码后重新读取，插件不会代为点击。");
    if (root.querySelector("iframe")) warnings.push("作业正文内嵌 iframe 内容未直接并入正文；已打开源码弹窗内可访问的同源 iframe 会单独尝试读取。");
    if (root.querySelector("canvas")) warnings.push("页面存在 Canvas 绘制内容，不能直接按文字导出。");
    warnings.push("仅记录当前页面已加载的可见内容；历史答题记录、查看源码弹窗等需手动打开后重新读取。顶部首次与最新结果分别记录，不推断未显示的提交历史。");
    if (!sourceCodeBlocks.length && [...root.querySelectorAll("a,button,span")].some(node => visible(node) && flat(rawText(node)) === "查看源码")) warnings.push("本次未取得已打开弹窗的学生源码。请先点题目旁“查看源码”，保持窗口打开后再读取；答案解析中的代码仍属于参考代码。");
    return {detected: detected || sourceCodeBlocks.length > 0, metadata, summary, attempts, questions, imageCount, bodyMarkdown, sourceCodeBlocks, sourceTargets, expandTargets, warnings};
  }
  return {extractDocument, hasSourceText};
});
