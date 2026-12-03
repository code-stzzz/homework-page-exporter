(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./detail-extractor.js"), require("./editor-reader.js"), require("./extractor.js"));
  else root.HomeworkAutoSources = factory(root.HomeworkDetails, root.HomeworkEditors, root.HomeworkExtractor);
})(typeof globalThis !== "undefined" ? globalThis : this, function (Details, Editors, Tables) {
  "use strict";
  const KEY = "__homeworkPageExporterSourceJobV1";
  const DIALOG = "[role='dialog'],dialog[open],.el-dialog__wrapper,.el-dialog,.el-message-box,.ant-modal,.ivu-modal,.v-dialog,.layui-layer";
  const flat = value => String(value || "").replace(/\s+/g, " ").trim();
  function visible(node) {
    for (let el = node; el; el = el.parentElement) {
      const style = el.ownerDocument.defaultView.getComputedStyle(el);
      if (el.hidden || el.getAttribute("aria-hidden") === "true" || style.display === "none" || ["hidden", "collapse"].includes(style.visibility)) return false;
    }
    return true;
  }
  function dialogs(doc, shown = true) { return [...doc.querySelectorAll(DIALOG)].filter(node => (!shown || visible(node)) && !node.parentElement?.closest(DIALOG)); }
  function signature(blocks) { return JSON.stringify(blocks.map(block => block.text)); }
  function rawCode(dialog) {
    return [...dialog.querySelectorAll("pre,code,textarea,.CodeMirror-code,.ace_text-layer,.view-lines,.cm-content")].filter(node => !node.parentElement?.closest("pre,code,textarea,.CodeMirror-code,.ace_text-layer,.view-lines,.cm-content")).map(node => node.tagName === "TEXTAREA" ? node.value : node.textContent).join("\n").replace(/\r\n?/g, "\n").trim();
  }
  function loading(dialog) { return [...dialog.querySelectorAll("[aria-busy='true'],.el-loading-mask,.ant-spin-spinning,.ivu-spin,.loading")].some(visible) || dialog.getAttribute("aria-busy") === "true"; }
  function read(doc) {
    let editors = [], failed = false;
    try { editors = Editors.captureLoadedEditors(); } catch { failed = true; }
    return Details.extractDocument(doc, {editors, editorReadFailed: failed});
  }
  const sleep = (doc, ms) => new Promise(resolve => doc.defaultView.setTimeout(resolve, ms));
  function check(doc, job) {
    if (job.cancelled) throw new Error("已停止逐题读取");
    if (doc.location.href !== job.url) throw new Error("页面已切换，已停止读取，防止混入其他学生的数据");
  }
  function identity(detail) {
    const {studentName, className, lessonName, lessonTime} = detail.metadata || {};
    return JSON.stringify([studentName, className, lessonName, lessonTime]);
  }
  function wrongSourcePlan(detail) {
    const targets = [], unresolved = [];
    const latest = detail.attempts?.find(attempt => attempt.label === "最新答题结果")?.items || [];
    const wrongNumbers = [...new Set(latest.filter(item => item.status === "incorrect").map(item => item.number))];
    for (const number of wrongNumbers) {
      const matches = detail.questions.filter(question => question.number === number && question.numberVerified);
      const question = matches.length === 1 ? matches[0] : null;
      const entry = {questionNumber: number, questionTitle: question?.title || `第 ${number} 题`};
      if (!question || question.latestResult !== "incorrect") {
        unresolved.push({...entry, status: "unknown", reason: "无法唯一确认题目或最新结果"});
      } else if (question.type === "编程题" || question.type === "创作题") {
        const links = detail.sourceTargets.filter(target => target.questionNumber === number && target.questionTitle === question.title);
        if (question.submissionCount === 0) continue;
        // A source entry bound to this question also evidences a submission; a bare red dot does not.
        if (links.length === 1 && (question.type === "编程题" || question.submissionCount > 0)) targets.push(links[0]);
        else unresolved.push({...entry, status: "unavailable", reason: "没有可唯一对应的学生源码入口"});
      }
    }
    return {targets, unresolved};
  }
  function pending(job) {
    if (job.running || job.status !== "needs-manual") return null;
    const index = job.waitingIndex ?? job.items.findIndex(item => ["failed", "partial"].includes(item.status));
    const item = job.items[index];
    return item ? {itemId: String(index), questionNumber: item.questionNumber, questionTitle: item.questionTitle, reason: item.reason} : null;
  }
  function view(doc) {
    const job = doc.defaultView[KEY];
    if (!job || doc.location.href !== job.url) return null;
    return {id: job.id, cursor: job.cursor, startedAt: job.startedAt, wrongOnly: Boolean(job.options.wrongOnly), running: job.running, status: job.status, message: job.message, total: job.items.length, discovered: job.discovered, processed: job.items.filter(item => !["pending", "reading", "not-read"].includes(item.status)).length, collected: job.blocks.length, pendingManual: pending(job), items: job.items.map(({questionNumber, questionTitle, status, reason, autoStatus, autoReason}, index) => ({itemId: String(index), questionNumber, questionTitle, status, reason, autoStatus, autoReason})), snapshot: job.running ? null : job.snapshot};
  }
  async function closeOwned(doc, job, dialog) {
    if (!dialog || !dialog.isConnected || !visible(dialog) || doc.location.href !== job.url) return true;
    const controls = [...dialog.querySelectorAll(".el-dialog__headerbtn,.el-message-box__headerbtn,.ant-modal-close,.ivu-modal-close,[aria-label='Close'],[aria-label='关闭'],button,a,[role='button']")].filter(visible);
    const close = controls.find(node => node.matches(".el-dialog__headerbtn,.el-message-box__headerbtn,.ant-modal-close,.ivu-modal-close,[aria-label='Close'],[aria-label='关闭']")) || controls.find(node => /^(关闭|取消|Close|Cancel)$/.test(flat(node.textContent)));
    if (close && !(close.tagName === "BUTTON" && close.form && close.type !== "button")) close.click();
    else if (dialog.tagName === "DIALOG" && typeof dialog.close === "function") dialog.close();
    else return false;
    const end = Date.now() + job.options.closeTimeoutMs;
    while (Date.now() < end && dialog.isConnected && visible(dialog)) await sleep(doc, job.options.pollMs);
    return !dialog.isConnected || !visible(dialog);
  }
  function sourceLink(doc, item) {
    const link = doc.querySelector(item.path);
    if (!link?.isConnected || !visible(link) || flat(link.textContent) !== "查看源码") return {error: "本题源码入口已变化，请重新采集当前页面"};
    const actionable = link.closest("a,button") || link;
    if (actionable.disabled || actionable.getAttribute("aria-disabled") === "true" || actionable.matches(".disabled,.is-disabled") || doc.defaultView.getComputedStyle(actionable).pointerEvents === "none") return {error: "源码入口不可用"};
    if (actionable.tagName === "BUTTON" && actionable.form && actionable.type !== "button") return {error: "入口可能提交表单，未自动点击"};
    if (actionable.tagName === "A") {
      const href = (actionable.getAttribute("href") || "").trim();
      if ((href && !/^(#|javascript:\s*(?:;|void\s*\(\s*0\s*\)\s*;?)?$)/i.test(href)) || actionable.target === "_blank") return {error: "源码入口会跳转新页面，未自动打开"};
    }
    return {link};
  }
  function locateTarget(targets, item) {
    const matches = targets.filter(target => item.questionNumber ? target.questionNumber === item.questionNumber
      : target.path === item.path && target.questionTitle === item.questionTitle);
    return matches.length === 1 ? matches[0] : null;
  }
  function open(doc, request) {
    if (doc.location.href !== request.url) throw new Error("作业页已切换，请为当前学生重新打开手动补充窗口");
    if (doc.defaultView[KEY]?.running) throw new Error("请先停止逐题读取，再手动打开源码");
    const current = read(doc);
    if (identity(current) !== identity({metadata: request.metadata})) throw new Error("学生或课次信息已变化，请重新采集，防止源码归错学生");
    if (dialogs(doc).length) throw new Error("请先复制并关闭网页已有的源码弹窗，再打开下一题");
    const targets = current.sourceTargets.filter(target => String(target.questionNumber) === String(request.questionNumber));
    if (targets.length !== 1) throw new Error("本题没有唯一可识别的源码入口，请在网页手动点击“查看源码”");
    const result = sourceLink(doc, targets[0]);
    if (result.error) throw new Error(result.error);
    result.link.click();
    return {questionNumber: targets[0].questionNumber, questionTitle: targets[0].questionTitle};
  }
  async function captureOne(doc, job, item) {
    check(doc, job);
    if (dialogs(doc).length) throw new Error("出现了其他弹窗，已停止；请先关闭弹窗再重新读取");
    const current = read(doc);
    if (identity(current) !== job.identity) throw new Error("学生或课次信息变化，已停止，防止源码归错学生");
    const freshTarget = locateTarget(job.options.wrongOnly ? wrongSourcePlan(current).targets : current.sourceTargets, item);
    if (!freshTarget && job.options.wrongOnly) {
      return {status: "skipped", reason: "本题已不满足最新未通过的编程题条件，未打开源码"};
    }
    if (!freshTarget) throw new Error("本题源码入口已变化，请重新采集当前页面");
    const {link, error} = sourceLink(doc, freshTarget);
    if (error) return {status: "failed", reason: error};
    Object.assign(item, freshTarget);
    const before = new Map(dialogs(doc, false).map(dialog => [dialog, rawCode(dialog)]));
    let active = null, candidate = null, stableText = "", stableSince = 0, emptySeen = false, fresh = false;
    let unreadableFrame = false;
    function finish(blocks) {
      const assigned = blocks.map(block => ({...block, sourceKind: "student", questionNumber: freshTarget.questionNumber,
        questionTitle: freshTarget.questionNumber ? freshTarget.questionTitle : "", association: freshTarget.questionNumber
          ? "按本题“查看源码”入口逐题采集" : "入口未能可靠识别题号，请老师核对", collectedAt: new Date().toISOString()}));
      job.previousSignature = signature(assigned);
      const complete = assigned.every(block => block.complete);
      return {status: complete ? "success" : "partial", reason: complete ? "已取得源码文本，请核对" : "仅取得部分代码，请核对完整性", blocks: assigned};
    }
    {
      link.click();
      const end = Date.now() + job.options.loadTimeoutMs;
      while (Date.now() < end) {
        check(doc, job);
        const opened = dialogs(doc);
        if (opened.length > 1) throw new Error("同时出现多个窗口，无法可靠对应本题，已停止");
        if (!opened.length) {
          candidate = null;
          stableSince = 0;
        } else {
          active = opened[0]; job.ownedDialog = active;
          if (loading(active)) { emptySeen = true; candidate = null; stableSince = 0; await sleep(doc, job.options.pollMs); continue; }
          const detail = read(doc);
          if (identity(detail) !== job.identity) throw new Error("学生或课次已变化，已停止读取");
          unreadableFrame = detail.warnings.some(warning => /^源码窗口含无法访问的 iframe|^源码 iframe 不允许/.test(warning));
          const blocks = detail.sourceCodeBlocks.filter(block => {
            const number = block.explicitNumber || block.questionNumber;
            return block.sourceKind !== "reference" && (!number || !item.questionNumber || number === item.questionNumber)
              && (block.sourceKind === "student" || (item.questionNumber && (number === item.questionNumber || block.submissionViewer)))
              && Details.hasSourceText(block.text);
          });
          if (!blocks.length) {
            if (!detail.sourceCodeBlocks.length && !Details.hasSourceText(rawCode(active))) emptySeen = true;
            candidate = null;
            stableSince = 0;
          }
          else {
            const key = signature(blocks);
            const raw = rawCode(active);
            // Reused dialogs can still contain the last question's code. Require evidence
            // of fresh content; identical legitimate programs may conservatively time out.
            // DOM highlighting/reflow alone does not prove that a reused model refreshed.
            fresh = emptySeen || (key !== job.previousSignature && (Boolean(job.previousSignature) || !before.has(active) || raw !== before.get(active)));
            if (!candidate || key !== stableText) { stableText = key; stableSince = Date.now(); }
            candidate = blocks;
            if (fresh && Date.now() - stableSince >= job.options.stableMs && blocks.every(block => block.complete)) return finish(blocks);
          }
        }
        await sleep(doc, job.options.pollMs);
      }
      if (candidate && fresh && Date.now() - stableSince >= job.options.stableMs) return finish(candidate);
      let reason = "源码弹窗已打开，等待编辑器返回本题代码超时";
      if (!active) reason = "点击本题查看源码后，等待源码弹窗打开超时";
      else if (candidate && !fresh) reason = "弹窗可能沿用上一题内容，未归入本题；请手动核对";
      else if (unreadableFrame) reason = "源码弹窗含无法读取的内嵌页面，请从网页复制本题源码补充";
      return {status: "failed", reason};
    }
  }
  function checkpoint(job) {
    for (const item of job.items) if (item.status === "pending") { item.status = "not-read"; item.reason = "本次未读取"; }
    job.snapshot.detail.sourceCodeBlocks = job.blocks;
    const summary = {status: job.status, message: job.message, startedAt: new Date(job.startedAt).toISOString(), finishedAt: new Date().toISOString(), total: job.items.length, discovered: job.discovered, success: job.items.filter(item => item.status === "success").length, partial: job.items.filter(item => item.status === "partial").length, manual: job.items.filter(item => item.status === "manual").length, items: job.items.map(({questionNumber, questionTitle, status, reason, autoStatus, autoReason}) => ({questionNumber, questionTitle, status, reason, autoStatus, autoReason}))};
    job.snapshot.detail.sourceCollection = summary;
    job.snapshot.detail.warnings = job.snapshot.detail.warnings.filter(warning => !/本次未取得已打开弹窗的学生源码|源码弹窗等需手动打开|^自动源码采集：/.test(warning));
    job.snapshot.detail.warnings.push(`自动源码采集：发现 ${job.discovered} 个入口，本次处理 ${job.items.length} 个，自动成功 ${summary.success} 个、部分 ${summary.partial} 个、手动补充 ${summary.manual} 个。未读取或失败项见逐题结果，不能认定源码已齐全。`);
    if (job.discovered > job.items.length && !job.snapshot.detail.warnings.includes("当前页超过50个源码入口，本次只处理前50个，请核对未处理范围。")) job.snapshot.detail.warnings.push("当前页超过50个源码入口，本次只处理前50个，请核对未处理范围。");
  }
  async function run(doc, job, startIndex = 0) {
    try {
      for (const [offset, item] of job.items.slice(startIndex).entries()) {
        check(doc, job);
        const index = startIndex + offset;
        job.cursor = index;
        item.status = "reading"; job.message = `正在读取 ${item.questionTitle}`;
        const outcome = await captureOne(doc, job, item);
        Object.assign(item, {status: outcome.status, reason: outcome.reason});
        if (outcome.blocks) job.blocks.push(...outcome.blocks.map(block => ({...block, collectionItemId: String(index)})));
        if (outcome.status !== "success" && outcome.status !== "skipped") {
          job.waitingIndex = index;
          job.status = "needs-manual";
          job.message = `${item.questionTitle} 未能完整读取，已暂停等待手动补充；复制网页源码到补充窗口，保存后继续下一题`;
          return;
        }
        job.cursor = index + 1;
        if (!await closeOwned(doc, job, job.ownedDialog)) throw new Error("未找到可靠的关闭按钮，已保留当前窗口并停止后续读取");
        job.ownedDialog = null;
        if (job.stepped && job.cursor < job.items.length) {
          job.status = "ready"; job.message = "已保存本题进度";
          return;
        }
        await sleep(doc, job.options.betweenMs);
      }
      job.status = job.items.some(item => !["success", "manual"].includes(item.status)) || job.blocks.some(block => !block.complete) ? "partial" : "complete";
      job.message = job.items.length ? "逐题读取完成，请核对结果后导出" : job.options.wrongOnly ? "没有可自动读取源码的最新未通过编程题，请核对结果" : "未找到当前页面已加载的“查看源码”入口";
    } catch (error) {
      job.status = job.cancelled ? "stopped" : "interrupted"; job.message = error.message || String(error);
      for (const item of job.items) if (item.status === "reading") { item.status = job.cancelled ? "stopped" : "failed"; item.reason = job.message; }
      // Leave the source window available for copying when stopped or interrupted.
    } finally {
      checkpoint(job);
      job.running = false;
    }
  }
  async function resume(doc, request) {
    const job = doc.defaultView[KEY];
    const current = job && pending(job);
    if (!job || job.id !== request.jobId || !current || current.itemId !== request.itemId) throw new Error("当前题目或任务已变化，请重新打开本题补充窗口");
    check(doc, job);
    if (identity(read(doc)) !== job.identity) throw new Error("学生或课次已变化，未保存或继续，防止代码归错学生");
    const index = Number(current.itemId), item = job.items[index];
    if (!["paste", "skip"].includes(request.action)) throw new Error("未知的补充操作");
    const code = String(request.text || "").replace(/\r\n?/g, "\n");
    if (request.action === "paste" && (!code.trim() || code.length > 500000)) throw new Error(code.trim() ? "单段代码超过500000字符，请核对后再添加" : "请先粘贴当前题目的学生源码");
    job.running = true; job.status = "running";
    item.autoStatus ||= item.status; item.autoReason ||= item.reason;
    if (request.action === "paste") {
      const block = {text: code, language: "cpp", sourceKind: "student", questionNumber: item.questionNumber, questionTitle: item.questionTitle, dialogTitle: "逐题读取失败后手动补充", method: "老师从本题源码弹窗复制粘贴", manual: true, complete: request.complete === true, association: "当前暂停的源码入口与老师核对", collectionItemId: current.itemId, collectedAt: new Date().toISOString()};
      job.blocks = job.blocks.filter(value => value.collectionItemId !== current.itemId && !(value.collectionItemId === undefined && value.questionNumber === item.questionNumber && value.sourceKind === "student"));
      job.blocks.push(block); item.status = "manual"; item.reason = "已手动补充；" + (block.complete ? "老师已核对完整" : "完整性尚未确认");
      // A paste supplies the text for this question but does not prove freshness for the next.
    } else { item.status = "skipped"; item.reason = "老师跳过本题，未补齐学生源码"; }
    job.cursor = index + 1;
    try {
      if (!await closeOwned(doc, job, job.ownedDialog)) throw new Error("已保留本次结果；请手动关闭网页源码弹窗，再按未读取题目补充");
      check(doc, job);
      job.ownedDialog = null; job.waitingIndex = undefined;
      job.previousSignature = "";
      if (job.stepped) {
        job.status = "ready"; job.message = "已处理当前题"; job.running = false;
        checkpoint(job);
        return view(doc);
      }
      for (const remaining of job.items.slice(index + 1)) if (remaining.status === "not-read") { remaining.status = "pending"; remaining.reason = ""; }
      job.message = "已处理当前题，正在继续后续源码";
      job.promise = Promise.resolve().then(() => run(doc, job, index + 1));
    } catch (error) { job.status = job.cancelled ? "stopped" : "interrupted"; job.message = error.message; job.running = false; checkpoint(job); }
    return view(doc);
  }
  function start(doc, options = {}, expandedDetail) {
    const previous = doc.defaultView[KEY];
    if (previous?.running && previous.url === doc.location.href) return view(doc);
    if (dialogs(doc).length) throw new Error("请先关闭当前页面已有的弹窗，再开始逐题读取源码");
    if (options.expandQuestions) {
      return captureBatch(doc, doc.location.href).then(result => {
        if (!result) throw new Error("请等待学生作业详情载入后再试");
        return start(doc, {...options, expandQuestions: false}, result.detail);
      });
    }
    const detail = expandedDetail || read(doc);
    if (!detail.detected || !detail.metadata?.studentName) throw new Error("请在单个学生的作业详情页使用逐题读取，并确认页面显示学生姓名");
    const selection = options.wrongOnly ? wrongSourcePlan(detail) : {targets: detail.sourceTargets || [], unresolved: []};
    const discovered = selection.targets.length;
    if (options.wrongOnly) for (const item of selection.unresolved) detail.warnings.push(`${item.questionTitle}：${item.reason}`);
    const settings = {pollMs: 200, stableMs: 1000, loadTimeoutMs: 12000, closeTimeoutMs: 2500, betweenMs: 400, ...options};
    const stepped = options.stepped === true;
    const job = {id: String(Date.now()) + "-" + Math.random().toString(36).slice(2), startedAt: Date.now(), url: doc.location.href, identity: identity(detail), stepped, cursor: 0, running: !stepped, cancelled: false, status: stepped ? "ready" : "running", message: "开始逐题读取源码", options: settings, discovered, items: selection.targets.slice(0, 50).map(target => ({...target, status: "pending", reason: ""})), blocks: [], previousSignature: "", ownedDialog: null, snapshot: {...Tables.extractDocument(doc), detail}};
    doc.defaultView[KEY] = job;
    if (!stepped) job.promise = Promise.resolve().then(() => run(doc, job));
    return view(doc);
  }
  function requireJob(doc, saved) {
    const detail = Details.extractDocument(doc, {metadataOnly: true});
    const expected = identity(saved.snapshot.detail);
    if (!detail.metadata?.studentName || identity(detail) !== expected) throw new Error("学生或课次与保存的进度不一致，请核对原作业页");
    const live = doc.defaultView[KEY];
    if (live?.id === saved.id && live.url === doc.location.href && live.identity === expected) return live;
    if (live?.running) throw new Error("当前作业页已有读取任务");
    const current = saved.cursor < saved.items.length ? read(doc) : null;
    const targets = current?.sourceTargets || [];
    const items = saved.items.map((item, index) => {
      if (index < saved.cursor) return {...item};
      const match = locateTarget(targets, item);
      if (!item.questionNumber || !match || saved.items.slice(saved.cursor).filter(other => other.questionNumber === item.questionNumber).length !== 1) {
        throw new Error(`无法在当前网页唯一对应 ${item.questionTitle}，已保留原草稿`);
      }
      return {...item, ...match};
    });
    const snapshot = current ? {...saved.snapshot, detail: current} : saved.snapshot;
    const blocks = saved.snapshot.detail.sourceCodeBlocks || [];
    const restored = {id: saved.id, startedAt: saved.startedAt, url: doc.location.href, identity: expected, stepped: true, cursor: saved.cursor, status: saved.status, message: saved.message, waitingIndex: saved.pendingManual ? Number(saved.pendingManual.itemId) : undefined, running: false, cancelled: false, options: {pollMs: 200, stableMs: 1000, loadTimeoutMs: 12000, closeTimeoutMs: 2500, betweenMs: 400, wrongOnly: saved.wrongOnly}, discovered: saved.discovered, items, blocks, previousSignature: "", ownedDialog: null, snapshot};
    doc.defaultView[KEY] = restored;
    return restored;
  }
  async function advance(doc, saved) {
    const job = requireJob(doc, saved);
    if (job.running || job.status === "needs-manual" || job.cursor !== saved.cursor) throw new Error("读取位置已变化，请刷新侧栏进度");
    job.cancelled = false; job.running = true;
    await run(doc, job, job.cursor);
    return view(doc);
  }
  async function supplement(doc, saved, request) {
    requireJob(doc, saved);
    return resume(doc, request);
  }
  async function reopen(doc, saved) {
    const job = requireJob(doc, saved);
    const current = pending(job);
    if (!current || job.running) throw new Error("当前没有待补充的题目");
    const detail = read(doc);
    const target = locateTarget(job.options.wrongOnly ? wrongSourcePlan(detail).targets : detail.sourceTargets, current);
    if (!target) throw new Error("当前页面没有可唯一对应的本题源码入口");
    if (job.ownedDialog?.isConnected && visible(job.ownedDialog)) return true;
    if (dialogs(doc).length) throw new Error("请先关闭网页上已有的弹窗");
    const {link, error} = sourceLink(doc, target);
    if (error) throw new Error(error);
    link.click();
    const deadline = Date.now() + job.options.closeTimeoutMs;
    while (Date.now() < deadline) {
      check(doc, job);
      const opened = dialogs(doc);
      if (opened.length > 1) throw new Error("网页出现多个弹窗，请核对本题后手动关闭其他弹窗");
      if (opened.length === 1) { job.ownedDialog = opened[0]; return true; }
      await sleep(doc, job.options.pollMs);
    }
    throw new Error("尚未检测到源码弹窗，请在作业页确认本题是否已打开");
  }
  function stop(doc) { const job = doc.defaultView[KEY]; if (job?.running) { job.cancelled = true; job.message = "正在停止，已读取内容会保留"; } return view(doc); }
  async function wait(doc) { await doc.defaultView[KEY]?.promise; return view(doc); }
  async function batchCode(doc, request, options = {}) {
    if (doc.location.href !== request.url) throw new Error("作业地址已改变");
    const current = read(doc);
    if (identity(current) !== identity({metadata: request.metadata})) throw new Error("作业身份已改变");
    const target = locateTarget(wrongSourcePlan(current).targets, request);
    if (!target) return {status: "skipped", reason: "当前页面已不满足最新未通过的编程题条件", blocks: []};
    const job = {url: request.url, identity: identity(current), options: {pollMs: 180, stableMs: 700, loadTimeoutMs: request.extendedWait ? 24000 : 8500, closeTimeoutMs: 1800, ...options}, previousSignature: "", ownedDialog: null};
    let outcome;
    try { outcome = await captureOne(doc, job, target); }
    catch (error) { outcome = {status: "failed", reason: error.message}; }
    const closed = await closeOwned(doc, job, job.ownedDialog);
    return {...outcome, questionNumber: target.questionNumber, questionTitle: target.questionTitle, blocks: outcome.blocks || [], closed};
  }
  async function captureBatch(doc, url, options = {}) {
    if (doc.location.href !== url) return null;
    let detail = Details.extractDocument(doc);
    if (!detail.detected || !detail.metadata?.studentName || !detail.metadata.lessonTime || !detail.metadata.className) return null;
    const original = identity(detail);
    const clicked = new Set();
    for (const target of detail.expandTargets.slice(0, 100)) {
      if (doc.location.href !== url) return null;
      const node = doc.querySelector(target.path);
      if (!node?.isConnected || !visible(node) || flat(node.textContent) !== "展开") continue;
      const control = node.closest("a,button,[role='button']") || node;
      if (clicked.has(control) || control.disabled || control.getAttribute("aria-disabled") === "true") continue;
      if (control.tagName === "BUTTON" && control.form && control.type !== "button") continue;
      const href = control.getAttribute("href");
      if (control.getAttribute("target") || (href && !/^(#|javascript:\s*(?:;|void\s*\(\s*0\s*\)\s*;?)?)$/i.test(href.trim()))) continue;
      clicked.add(control);
      node.click();
    }
    if (clicked.size) {
      await sleep(doc, options.waitMs ?? 500);
      detail = Details.extractDocument(doc);
      if (doc.location.href !== url || identity(detail) !== original) throw new Error("展开题目后页面身份发生变化");
    }
    return {detail, plan: wrongSourcePlan(detail), remainingCollapsed: detail.expandTargets.length};
  }
  return {start, status: view, stop, wait, open, resume, advance, supplement, reopen,
    capture: doc => ({...Tables.extractDocument(doc), detail: read(doc)}), wrongSourcePlan, batchCode, captureBatch};
});
