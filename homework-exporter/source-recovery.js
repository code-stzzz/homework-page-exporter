"use strict";
const $ = id => document.getElementById(id);
const token = location.hash.slice(1);
let currentItem = null, timer = null, sending = false;
const message = (text, error = false) => { $("status").textContent = text; $("status").dataset.error = String(error); };
async function request(action, values = {}) {
  const result = await chrome.runtime.sendMessage({type: "homework-source-recovery", token, action, ...values});
  if (!result?.ok) throw new Error(result?.error || "补充窗口未收到结果，请从插件失败题目重新打开。");
  return result.state;
}
function render(state) {
  const pending = state.pendingManual;
  const metadata = state.snapshot?.detail?.metadata || {};
  if (metadata.studentName) $("student").textContent = [metadata.studentName, metadata.className, metadata.lessonName].filter(Boolean).join(" · ");
  $("editor").hidden = !pending; $("finished").hidden = Boolean(pending) || state.running;
  if (pending) {
    if (currentItem !== pending.itemId) {
      currentItem = pending.itemId; $("code").value = ""; $("complete").checked = false;
    }
    $("question").textContent = pending.questionNumber ? `第 ${pending.questionNumber} 题 · ${pending.questionTitle}` : pending.questionTitle;
    $("reason").textContent = pending.reason;
    message("本题未能完整读取，已暂停。粘贴后保存，即可继续下一题。");
  } else {
    $("question").textContent = state.running ? "正在继续读取后续题目…" : "本次逐题读取已结束";
    message(state.message);
  }
  clearTimeout(timer);
  if (state.running || pending) timer = setTimeout(refresh, 900);
}
async function refresh() {
  if (sending) return;
  try { render(await request("get")); }
  catch (error) { $("editor").hidden = true; $("finished").hidden = false; message(error.message, true); }
}
async function resume(skip = false) {
  if (sending || currentItem === null) return;
  const text = $("code").value;
  if (!skip && !text.trim()) { message("请先从旁边的源码弹窗复制代码，粘贴到输入框。", true); return; }
  if (!skip && text.length > 500000) { message("单段代码超过500000字符，请核对粘贴内容。", true); return; }
  sending = true; clearTimeout(timer);
  for (const id of ["saveContinue", "skip", "later"]) $(id).disabled = true;
  try { render(await request("resume", {itemId: currentItem, text, complete: $("complete").checked, skip})); }
  catch (error) { message(error.message, true); }
  finally { sending = false; for (const id of ["saveContinue", "skip", "later"]) $(id).disabled = false; }
}
async function focusSource() { try { await request("focus"); } catch (error) { message(error.message, true); } }
$("saveContinue").addEventListener("click", () => resume());
$("skip").addEventListener("click", () => resume(true));
$("later").addEventListener("click", () => window.close());
$("focusSource").addEventListener("click", focusSource);
$("backToSource").addEventListener("click", focusSource);
$("code").addEventListener("input", () => { $("complete").checked = false; });
refresh();
