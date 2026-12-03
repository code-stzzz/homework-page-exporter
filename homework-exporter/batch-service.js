(function () {
  "use strict";
  const List = globalThis.HomeworkBatchList;
  const NATIVE = "com.homework.feedback";
  const parserFiles = ["extractor.js", "detail-extractor.js", "editor-reader.js", "auto-source.js"];
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  let database;
  let running;
  let starting = false;
  function checkTotal(job, total) {
    if (job.expected === null || job.expected === total) return;
    const error = new Error(`当前筛选的总条数从 ${job.expected} 条变为 ${total} 条，请重新确认范围`);
    error.scopeChanged = true;
    throw error;
  }

  function openStore() {
    if (!database) {
      database = new Promise((resolve, reject) => {
        const request = indexedDB.open("homework-batch-local", 1);
        request.onupgradeneeded = () => request.result.createObjectStore("data");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    }
    return database;
  }
  async function get(key) {
    const db = await openStore();
    return new Promise((resolve, reject) => {
      const request = db.transaction("data").objectStore("data").get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  async function persist(job, record) {
    const db = await openStore();
    await new Promise((resolve, reject) => {
      const tx = db.transaction("data", "readwrite");
      const data = tx.objectStore("data");
      data.put(job, "active");
      if (record) data.put(record, [job.id, record.index]);
      tx.oncomplete = resolve;
      tx.onabort = tx.onerror = () => reject(tx.error || new Error("无法保存本地批次"));
    });
  }
  function publicState(job) {
    if (!job) return null;
    const statuses = Object.values(job.results);
    const state = running?.id === job.id ? "running" : job.status === "running" ? "interrupted" : job.status;
    return {
      id: job.id, mode: job.mode, status: state, message: state === "interrupted" && job.status === "running" ? "上一次读取中断，可继续本地进度" : job.message,
      scope: {courseType: job.scope.courseType, gradingLabel: job.gradingLabel, start: job.scope.start, end: job.scope.end},
      expected: job.expected, discovered: job.queue.length, processed: statuses.length,
      succeeded: statuses.filter(value => value === "success").length,
      partial: statuses.filter(value => value === "partial").length,
      failed: statuses.filter(value => value === "failed").length,
      duplicates: statuses.filter(value => value === "duplicate").length,
      retryable: retryIndexes(job).length,
      native: job.native
    };
  }
  function retryIndexes(job) {
    return Object.entries(job.results).filter(([index, status]) =>
      status === "partial" || status === "failed" || (status === "duplicate" && !job.queue[index].target)).map(([index]) => Number(index));
  }
  async function execute(tabId, world, func, args = [], documentId) {
    const target = documentId ? {tabId, documentIds: [documentId]} : {tabId};
    const [response] = await chrome.scripting.executeScript({target, world, func, args});
    return response?.result;
  }
  async function until(job, operation, timeout = 18000) {
    const deadline = Date.now() + timeout;
    let last;
    while (Date.now() < deadline && !job.cancelled) {
      try {
        const result = await operation();
        if (result) return result;
      } catch (error) { last = error; }
      await pause(300);
    }
    throw new Error(job.cancelled ? "采集已暂停" : last?.message || "等待作业页面加载超时");
  }
  async function listPage(job, page) {
    const tabId = job.runner;
    const url = List.pageUrl(job.scope, page);
    const before = await chrome.tabs.get(tabId);
    if (before.url !== url || before.status !== "complete") await chrome.tabs.update(tabId, {url});
    return until(job, async () => {
      const tab = await chrome.tabs.get(tabId);
      if (tab.status !== "complete") return null;
      const scope = List.parseList(tab.url);
      if (!scope || scope.key !== job.scope.key || scope.page !== page) throw new Error("未到达本次筛选的列表页，请检查小码王登录状态");
      const [inject] = await chrome.scripting.executeScript({target: {tabId}, files: ["batch-list.js"]});
      const result = await execute(tabId, "ISOLATED", request => globalThis.HomeworkBatchList.scan(document, request), [{key: job.scope.key, page}], inject?.documentId);
      if (!result?.ready) throw new Error(result?.reason || "列表还未加载");
      return {result, documentId: inject?.documentId};
    });
  }
  async function discover(job) {
    let page = job.mode === "sample" ? job.scope.page : job.pages.length + 1;
    while (!job.cancelled) {
      const {result} = await listPage(job, page);
      checkTotal(job, result.total);
      job.expected = result.total;
      job.gradingLabel ||= result.gradingLabel;
      const entries = job.mode === "sample" ? result.entries.slice(job.sampleRow - 1, job.sampleRow) : result.entries;
      if (job.mode === "sample" && result.total && !entries.length) throw new Error("选择的样本行不在当前页");
      job.pages.push({page, count: result.entries.length, sections: job.mode === "sample" ? [] : result.sections});
      job.queue.push(...entries.map(entry => ({...entry, page})));
      job.message = `已确认 ${job.pages.length} 页，找到 ${job.queue.length} 个待处理入口`;
      const last = job.mode === "sample" || page >= Math.max(1, Math.ceil(result.total / job.scope.limit));
      if (last) job.phase = "read";
      await persist(job);
      if (last) return;
      page++;
    }
  }
  async function openDetail(job, item, savedTarget) {
    const tabId = job.runner;
    const {result, documentId} = await listPage(job, item.page);
    checkTotal(job, result.total);
    const opened = savedTarget ? {target: savedTarget} : await execute(tabId, "ISOLATED", request => globalThis.HomeworkBatchList.openRow(document, request),
      [{key: job.scope.key, page: item.page, total: job.expected, entry: item,
        allowPosition: job.mode === "all" || (!item.key && !item.identity)}], documentId);
    if (opened?.total !== undefined) checkTotal(job, opened.total);
    if (opened?.target) await chrome.tabs.update(tabId, {url: opened.target.url});
    if (!opened?.target && !opened?.clicked) throw new Error(opened?.reason || "没有可用的作业详情入口");
    return until(job, async () => {
      const tab = await chrome.tabs.get(tabId);
      const target = List.detailUrl(tab.url);
      if (!target || tab.status !== "complete") return null;
      const expectedId = (opened.target || item.target)?.homeworkId;
      if (expectedId && target.homeworkId !== expectedId) throw new Error("详情作业 ID 与列表入口不一致");
      const [page] = await chrome.scripting.executeScript({target: {tabId}, world: "MAIN", files: parserFiles});
      const data = await execute(tabId, "MAIN", url => globalThis.HomeworkAutoSources.captureBatch(document, url), [target.url], page?.documentId);
      return data ? {...data, ...target, documentId: page?.documentId, positioned: opened.positioned} : null;
    });
  }
  async function collect(job, item, index, existing) {
    const saved = existing?.detail ? List.detailUrl(existing.source) : null;
    const verified = saved && saved.homeworkId === existing.homeworkId ? saved : null;
    const {detail, plan, homeworkId, url, documentId, remainingCollapsed, positioned} = await openDetail(job, item, verified);
    if (positioned) item = {page: item.page, index: item.index};
    else if (verified) item = existing.item;
    const previous = job.homeworks[homeworkId];
    if (previous !== undefined && previous !== index) {
      return {index, item, homeworkId, source: url, status: "duplicate", reason: "同一平台作业 ID 已处理"};
    }
    const sources = [], sourceOutcomes = [...plan.unresolved];
    let available = true;
    for (const question of plan.targets) {
      let result;
      if (job.cancelled || !available) result = {status: "not-read", reason: job.cancelled ? "本次手动暂停" : "上一个源码弹窗需手动关闭"};
      else try {
        result = await execute(job.runner, "MAIN", request => globalThis.HomeworkAutoSources.batchCode(document, request),
          [{url, metadata: detail.metadata, questionNumber: question.questionNumber, questionTitle: question.questionTitle,
            extendedWait: Boolean(existing)}], documentId);
        if (!result) throw new Error("源码弹窗未返回读取结果");
      } catch (error) { result = {status: "failed", reason: error.message}; }
      sourceOutcomes.push({questionNumber: question.questionNumber, questionTitle: question.questionTitle, status: result.status, reason: result.reason});
      sources.push(...(result.blocks || []).filter(block => block.sourceKind === "student" && block.questionNumber === question.questionNumber));
      if (result.closed === false) available = false;
    }
    detail.sourceCodeBlocks = sources;
    if (sourceOutcomes.length) {
      detail.sourceCollection = {
        discovered: plan.targets.length, total: sourceOutcomes.length,
        success: sourceOutcomes.filter(item => item.status === "success").length,
        partial: sourceOutcomes.filter(item => item.status === "partial").length,
        message: "仅处理最新未通过的编程题，详情见逐题状态",
        items: sourceOutcomes.map(item => ({...item, questionTitle: `第 ${item.questionNumber} 题 · ${item.questionTitle}`}))
      };
    }
    delete detail.sourceTargets;
    delete detail.expandTargets;
    detail.warnings = detail.warnings.filter(warning => !/^本次未取得已打开弹窗的学生源码|^仅记录当前页面已加载/.test(warning));
    detail.warnings.push("本批仅尝试读取最新未通过的编程题学生源码。题干和参考解析为页面正文。");
    const latest = detail.attempts.find(row => row.label === "最新答题结果")?.items || [];
    const count = Number(detail.summary.total || latest.length);
    const unique = new Set(detail.questions.filter(question => question.numberVerified).map(question => question.number));
    const reliable = count > 0 && unique.size === count && detail.questions.length === count && latest.length === count
      && latest.every(item => unique.has(item.number) && item.status !== "unknown") && new Set(latest.map(item => item.number)).size === count;
    const needsReview = sourceOutcomes.some(item => item.status !== "success" && item.status !== "skipped");
    const reason = [!reliable && "逐题结构或最新结果不完整", remainingCollapsed > 0 && "部分题目仍折叠", needsReview && "部分错题源码需要补充"].filter(Boolean).join("；");
    return {index, item, homeworkId, source: url, capturedAt: new Date().toISOString(), status: reason ? "partial" : "success", reason, detail, sourceOutcomes};
  }
  async function bundle(job) {
    const records = [];
    for (const index of Object.keys(job.results).map(Number).sort((a, b) => a - b)) {
      const record = await get([job.id, index]);
      if (!record) throw new Error("批次结构不完整，请重新采集或核对本地存储");
      records.push(record);
    }
    return {
      format: "xiaomawang-cpp-homework-batch", version: 1, batchId: job.id, mode: job.mode, status: job.status,
      startedAt: job.startedAt, exportedAt: new Date().toISOString(),
      scope: {url: job.scope.url, startTime: job.scope.start, endTime: job.scope.end, courseType: job.scope.courseType,
        gradingFilter: job.scope.gradingFilter, gradingLabel: job.gradingLabel, siteTotal: job.expected},
      pages: job.pages.map(({signature, ...page}) => page), planned: job.queue.length, records
    };
  }
  async function generate(job) {
    if (!Object.keys(job.homeworks).length) throw new Error("尚未采集到作业详情，请先重试异常作业");
    const result = await chrome.runtime.sendNativeMessage(NATIVE, {action: "generate", batch: await bundle(job)});
    if (!result?.ok) throw new Error(result?.error || "本机反馈程序未返回成功结果");
    return {state: "complete", directory: result.directory};
  }
  async function closeRunner(job) {
    if (!job.runner) return;
    try {
      const tab = await chrome.tabs.get(job.runner);
      if (List.parseList(tab.url)?.key === job.scope.key || List.detailUrl(tab.url)) await chrome.tabs.remove(job.runner);
    } catch { /* The runner may already have been closed by the user. */ }
    job.runner = null;
  }
  async function storeResult(job, record) {
    if (record.homeworkId && record.detail) job.homeworks[record.homeworkId] = record.index;
    job.results[record.index] = record.status;
    await persist(job, record);
  }
  async function recoverPositions(job) {
    if (job.mode !== "all") return;
    const holes = Object.keys(job.results).map(Number).filter(index =>
      job.results[index] === "duplicate" && !job.queue[index].target);
    if (!holes.length) return;
    job.message = "列表中有重复打开的作业，正在重新遍历当前筛选补齐";
    await persist(job);
    // Recheck each position at most once. A detail ID can fill only one slot.
    for (const {page, index} of job.queue) {
      if (!holes.length || job.cancelled) break;
      let record;
      try { record = await collect(job, {page, index}, holes[0]); }
      catch (error) {
        if (job.cancelled || error.scopeChanged) throw error;
        continue;
      }
      if (!record.detail) continue;
      await storeResult(job, record);
      holes.shift();
    }
  }
  async function run(job, retry) {
    running = job;
    job.status = "running";
    try {
      await persist(job);
      const tab = await chrome.tabs.create({windowId: job.windowId, url: List.pageUrl(job.scope, job.mode === "sample" ? job.scope.page : 1), active: Boolean(retry)});
      job.runner = tab.id;
      if (job.phase === "discover") await discover(job);
      const indexes = retry || job.queue.map((_, index) => index).filter(index => !job.results[index]);
      for (const index of indexes) {
        if (job.cancelled) break;
        job.message = `正在读取第 ${index + 1} 份作业`;
        await persist(job);
        const stored = retry ? await get([job.id, index]) : null;
        let record;
        try { record = await collect(job, job.queue[index], index, stored); }
        catch (error) {
          if (job.cancelled || error.scopeChanged) throw error;
          record = {index, item: job.queue[index], status: "failed", reason: error.message};
        }
        await storeResult(job, stored?.detail && !record.detail ? {...stored, retryError: record.reason} : record);
      }
      if (!job.cancelled) await recoverPositions(job);
      job.status = job.cancelled ? "paused" : "complete";
      const coverage = Object.keys(job.homeworks).length;
      job.message = job.cancelled ? "已暂停，保留当前进度"
        : coverage < job.queue.length ? `已采集 ${coverage}/${job.queue.length} 份作业详情，请核对异常条目`
          : `已采集 ${coverage}/${job.queue.length} 份作业详情`;
      await persist(job);
      if (job.autoGenerate && job.status === "complete" && coverage) {
        try { job.native = await generate(job); }
        catch (error) { job.native = {state: "unavailable", error: error.message}; }
      }
    } catch (error) {
      job.status = job.cancelled ? "paused" : "interrupted";
      job.message = error.message || String(error);
    } finally {
      await closeRunner(job);
      try { await persist(job); }
      finally { running = null; }
    }
  }
  async function handle(message) {
    if (message.action === "status") return {state: publicState(running || await get("active"))};
    if (message.action === "pause") {
      if (running) { running.cancelled = true; running.message = "当前操作结束后暂停"; }
      return {state: publicState(running || await get("active"))};
    }
    if (message.action === "start") {
      if (running || starting) throw new Error("正在处理一个批次");
      starting = true;
      try {
        const [tab] = await chrome.tabs.query({active: true, windowId: message.windowId});
        const scope = List.parseList(tab?.url);
        if (!scope || tab.id !== message.tabId || scope.key !== message.key || scope.page !== message.page) throw new Error("请先确认当前 C++ 作业列表的筛选范围");
        const previous = await get("active");
        if (previous && !previous.exported && !previous.native?.directory && Object.keys(previous.results).length && message.replace !== true) {
          throw new Error("请先导出上一批原始数据，或确认另开批次");
        }
        const mode = message.mode === "sample" ? "sample" : "all";
        const sampleRow = Number(message.sampleRow || 1);
        if (!Number.isInteger(sampleRow) || sampleRow < 1 || sampleRow > scope.limit) throw new Error("样本行号超出本页范围");
        const job = {id: crypto.randomUUID(), windowId: tab.windowId, scope, mode, sampleRow, status: "running", startedAt: new Date().toISOString(),
          autoGenerate: message.autoGenerate === true, phase: "discover", expected: null, pages: [], queue: [], results: {}, homeworks: {}, message: "正在核对作业列表"};
        void run(job).catch(console.error);
        return {state: publicState(job)};
      } finally { starting = false; }
    }
    const job = running || await get("active");
    if (!job || job.id !== message.jobId) throw new Error("没有可用的本地批次");
    if (message.action === "export") return {batch: await bundle(job)};
    if (running) throw new Error("请等待当前操作结束");
    if (message.action === "exported") { job.exported = true; await persist(job); return {state: publicState(job)}; }
    if (message.action === "resume" || message.action === "retry") {
      let indexes;
      if (message.action === "retry") {
        indexes = retryIndexes(job);
        if (!indexes.length) throw new Error("没有待重试的作业");
      } else {
        if (!["paused", "interrupted", "running"].includes(job.status)) throw new Error("当前批次无需续读");
        if (!Object.keys(job.results).length && job.pages.some(page => page.signature) && job.queue.some(item => !item.target && !item.key)) {
          job.phase = "discover";
          job.pages = [];
          job.queue = [];
        }
      }
      job.cancelled = false;
      void run(job, indexes).catch(console.error);
      return {state: publicState(job)};
    }
    if (message.action === "generate") {
      job.native = await generate(job);
      await persist(job);
      return {state: publicState(job)};
    }
    throw new Error("未知批次操作");
  }
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.type !== "homework-batch") return false;
    if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL("popup.html")) {
      reply({ok: false, error: "仅插件侧栏可操作批次"});
      return false;
    }
    handle(message).then(result => reply({ok: true, ...result}), error => reply({ok: false, error: error.message || String(error)}));
    return true;
  });
})();
