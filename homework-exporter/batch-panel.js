globalThis.HomeworkBatchPanel = (() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const format = new Intl.DateTimeFormat("sv-SE", {timeZone: "Asia/Shanghai"});
  const sitePermission = "https://new-teacher-vip.xiaomawang.com/*";
  let initialized = false, page, scope, windowId, state, busy = false, timer;

  async function request(action, fields = {}) {
    const result = await chrome.runtime.sendMessage({type: "homework-batch", action, jobId: state?.id, ...fields});
    if (!result?.ok) throw new Error(result?.error || "批次未返回结果");
    return result;
  }

  function render() {
    $("batchPanel").hidden = !scope && !state;
    $("batchStart").hidden = !scope;
    $("batchScope").textContent = scope ? `上课日期 ${format.format(scope.start * 1000)} 至 ${format.format(scope.end * 1000)} · 按网页当前课程体系和批改状态` : "";
    $("batchSample").disabled = $("batchAll").disabled = busy || state?.status === "running";
    const running = state?.status === "running";
    const recoverable = ["paused", "interrupted"].includes(state?.status);
    $("batchPause").hidden = !running;
    $("batchResume").hidden = !recoverable;
    $("batchRetry").hidden = !state?.retryable || running;
    for (const id of ["batchJson", "batchMarkdown"]) $(id).hidden = !state?.processed || running;
    $("batchGenerate").hidden = running || !state || !state.succeeded && !state.partial;
    for (const id of ["batchPause", "batchResume", "batchRetry", "batchJson", "batchMarkdown", "batchGenerate"]) $(id).disabled = busy;
    if (!state) { $("batchStatus").textContent = ""; return; }
    const total = state.expected === null ? "待确认" : state.expected;
    $("batchStatus").textContent = `${state.mode === "sample" ? "样本" : "批量"} · 网页共 ${total} 条 · 处理 ${state.processed}/${state.discovered} · 成功 ${state.succeeded} · 部分 ${state.partial} · 失败 ${state.failed} · 重复 ${state.duplicates}`;
    $("batchMessage").textContent = state.native?.directory ? `反馈已生成到 ${state.native.directory}`
      : state.native?.state === "unavailable" ? "原始数据已保留。请安装本机反馈连接器后点「在本机生成反馈」。" : state.message;
  }

  async function refresh() {
    clearTimeout(timer);
    try {
      state = (await request("status")).state;
      render();
      if (state?.status === "running") timer = setTimeout(refresh, 900);
    } catch (error) { $("batchMessage").textContent = error.message; }
  }

  async function withOperation(work) {
    if (busy) return;
    busy = true;
    render();
    try { await work(); }
    catch (error) { $("batchMessage").textContent = error.message; }
    finally {
      busy = false;
      // Button state can update without clearing errors from the command.
      const message = $("batchMessage").textContent;
      render();
      $("batchMessage").textContent = message;
    }
  }

  async function start(mode) {
    if (!scope || !page) return;
    const binding = {windowId, tabId: page.tabId, key: scope.key, page: scope.page, mode, sampleRow: Number($("batchSampleRow").value)};
    const autoGenerate = $("batchAuto").checked;
    await withOperation(async () => {
      const permission = {origins: [sitePermission]};
      if (autoGenerate) permission.permissions = ["nativeMessaging"];
      if (!await chrome.permissions.request(permission)) throw new Error("批量读取需要小码王站点许可。可取消自动生成反馈后重试。");
      state = (await request("start", {...binding, autoGenerate})).state;
      await refresh();
    });
  }

  function rawMarkdown(batch) {
    const captured = batch.records.filter(record => record.detail).length;
    const failed = batch.records.filter(record => record.status === "failed").length;
    const duplicates = batch.records.filter(record => record.status === "duplicate").length;
    const output = ["# C++ 作业采集原始记录", "", `本批范围 ${format.format(batch.scope.startTime * 1000)} 至 ${format.format(batch.scope.endTime * 1000)}`, "",
      `采集到作业详情 ${captured} / 本批计划 ${batch.planned} 份。失败 ${failed} 条，重复 ${duplicates} 条，列表共 ${batch.scope.siteTotal ?? "待确认"} 条。`, ""];
    for (const record of batch.records) {
      output.push(`## 采集条目 ${record.index + 1}`, "");
      if (record.reason) output.push(record.reason, "");
      if (!record.detail) continue;
      const detail = record.detail;
      const report = HomeworkReport.buildDetail({pageTitle: "小码王 C++ 作业详情", source: record.source, capturedAt: record.capturedAt, detail});
      output.push(HomeworkReport.detailMarkdown(report).replace(/^# /m, "### "), "");
    }
    return output.join("\n");
  }

  async function download(format) {
    const {batch} = await request("export");
    const content = format === "json" ? JSON.stringify(batch, null, 2) + "\n" : rawMarkdown(batch);
    const url = URL.createObjectURL(new Blob([content], {type: format === "json" ? "application/json" : "text/markdown;charset=utf-8"}));
    try {
      await chrome.downloads.download({url, filename: `C++作业-${batch.batchId.slice(0, 8)}-原始.${format}`, saveAs: true});
      await request("exported");
      $("batchMessage").textContent = "已交给 Edge 保存文件。";
    } finally { setTimeout(() => URL.revokeObjectURL(url), 60000); }
  }

  function bind() {
    $("batchSample").addEventListener("click", () => start("sample"));
    $("batchAll").addEventListener("click", () => start("all"));
    for (const action of ["pause", "resume", "retry"]) {
      $(`batch${action[0].toUpperCase()}${action.slice(1)}`).addEventListener("click", () => withOperation(async () => {
        state = (await request(action)).state;
        await refresh();
      }));
    }
    $("batchJson").addEventListener("click", () => withOperation(() => download("json")));
    $("batchMarkdown").addEventListener("click", () => withOperation(() => download("md")));
    $("batchGenerate").addEventListener("click", () => withOperation(async () => {
      if (!await chrome.permissions.request({permissions: ["nativeMessaging"]})) throw new Error("未连接本机反馈程序");
      try {
        state = (await request("generate")).state;
        render();
      } catch (error) { throw new Error(`本机反馈生成失败。请核对连接器安装，也可导出原始 JSON。 ${error.message}`); }
    }));
  }
  return {
    context(id, current) {
      windowId = id;
      page = current;
      scope = current && HomeworkBatchList.parseList(current.url);
      if (!initialized) { initialized = true; bind(); void refresh(); }
      render();
    }
  };
})();
