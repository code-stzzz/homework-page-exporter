(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.HomeworkBatchList = api;
})(globalThis, function () {
  "use strict";
  const ORIGIN = "https://new-teacher-vip.xiaomawang.com";
  const PATH = "/feedback/allHomeworks";
  const LIST = "table,[role='table'],[role='grid']";
  const ROW = "tr,[role='row']";
  const ACTION = /^(批改作业|查看作业|查看详情|查看批改|查看)$/.source;
  const text = value => String(value || "").replace(/\s+/g, " ").trim();

  function parseList(value) {
    let url;
    try { url = new URL(value); } catch { return null; }
    if (url.origin !== ORIGIN || url.pathname.replace(/\/$/, "") !== PATH || url.searchParams.get("subjectType") !== "3") return null;
    const filters = url.searchParams;
    const start = Number(filters.get("startTime"));
    const end = Number(filters.get("endTime"));
    const limit = Number(filters.get("limit") || "20");
    const page = Number(filters.get("page") || "1");
    if (![start, end, page, limit].every(Number.isSafeInteger) || start < 1 || start > end || page < 1 || limit < 1 || limit > 200) return null;
    url.hash = "";
    const key = new URL(url);
    key.searchParams.delete("page");
    key.searchParams.set("limit", String(limit));
    key.searchParams.sort();
    return {url: url.href, key: key.href, start, end, limit, page, courseType: filters.get("courseType"), gradingFilter: filters.get("checkedRadio")};
  }
  function pageUrl(scope, page) {
    const url = new URL(scope.url);
    url.searchParams.set("page", String(page));
    url.searchParams.set("limit", String(scope.limit));
    return url.href;
  }
  function detailUrl(value, base = ORIGIN) {
    if (!value) return null;
    let url;
    try { url = new URL(value, base); } catch { return null; }
    if (url.origin !== ORIGIN || !/^\/feedback\/allHomeworks\/edit-course\d+\/?$/.test(url.pathname)
      || url.searchParams.get("subjectType") !== "3" || !/^[1-9]\d*$/.test(url.searchParams.get("homeworkId") || "")) return null;
    return {homeworkId: url.searchParams.get("homeworkId"), url: url.href};
  }
  function visible(node) {
    for (let el = node; el; el = el.parentElement) {
      if (el.hidden || el.getAttribute("aria-hidden") === "true") return false;
      const style = el.ownerDocument.defaultView.getComputedStyle(el);
      if (style.display === "none" || /hidden|collapse/.test(style.visibility)) return false;
    }
    return true;
  }
  function rowKey(row) {
    return row.getAttribute("data-row-key") || row.getAttribute("data-key") || null;
  }
  function leaves(root, elements, pattern) {
    const found = [...root.querySelectorAll(elements)].filter(node => pattern.test(text(node.textContent)) && visible(node));
    return found.filter(node => !found.some(other => other !== node && node.contains(other)));
  }
  function actionFor(row) {
    const controls = leaves(row, "a,button,[role='link'],[role='button'],span", new RegExp(ACTION));
    const actions = [...new Set(controls.map(node => node.closest("a,button,[role='link'],[role='button']") || node))]
      .filter(node => row.contains(node) && !node.disabled && node.getAttribute("aria-disabled") !== "true");
    if (actions.length !== 1) return null;
    const control = actions[0];
    if (control.tagName === "BUTTON" && control.form && control.type !== "button") return null;
    const href = control.getAttribute("href");
    const target = detailUrl(href);
    if (href && !target && !/^(#|javascript:\s*(?:;|void\s*\(\s*0\s*\)\s*;?)?)$/i.test(href.trim())) return null;
    if (!target && control.getAttribute("target") === "_blank") return null;
    return {control, target};
  }
  function columnsOf(row) {
    return [...row.children].filter(cell => cell.matches("td,th,[role='cell'],[role='columnheader'],[role='gridcell']"))
      .map(cell => text(cell.getAttribute("title") || cell.textContent));
  }
  function inspect(doc, request) {
    const scope = parseList(doc.location.href);
    if (!scope || scope.key !== request.key || scope.page !== request.page) throw new Error("作业列表的筛选条件或页码已变化");
    const totals = [...new Set(leaves(doc, "li,span,div", /^共\s*[\d,]+\s*条(?:记录)?$/).map(node => Number(text(node.textContent).replace(/\D/g, ""))))];
    if (totals.length !== 1 || !Number.isSafeInteger(totals[0])) return {ready: false, reason: "等待作业列表的总条数"};
    const total = totals[0];
    const needed = Math.max(0, Math.min(scope.limit, total - (scope.page - 1) * scope.limit));
    const sections = [...doc.querySelectorAll(LIST)].filter(visible).map(table => [...table.querySelectorAll(ROW)]
      .filter(row => row.closest(LIST) === table && !row.closest("thead") && visible(row) && row.querySelector("td,[role='cell'],[role='gridcell']")));
    if (total === 0 && !sections.some(rows => rows.some(actionFor))) {
      return {ready: true, total, entries: [], sections: [], signature: "empty", gradingLabel: gradingLabel(doc)};
    }
    const groups = sections.map(rows => rows.map(row => ({row, action: actionFor(row)})).filter(entry => entry.action)).filter(group => group.length);
    const candidates = groups.filter(group => group.length === needed);
    if (!needed || !candidates.length) return {ready: false, reason: `需要本页 ${needed} 个详情入口，当前可识别 ${Math.max(0, ...groups.map(group => group.length))} 个`};
    const stableIds = group => group.map(({row, action}) => action.target?.homeworkId || rowKey(row));
    const primary = candidates[0];
    const ids = stableIds(primary);
    if (candidates.length > 1 && (!ids.every(Boolean) || new Set(ids).size !== ids.length
      || candidates.some(group => JSON.stringify(stableIds(group)) !== JSON.stringify(ids)))) {
      return {ready: false, reason: "检测到多个无法对齐的作业操作表"};
    }
    const parts = sections.filter(rows => rows.length === needed).map(rows => rows.map(row => ({key: rowKey(row), cells: columnsOf(row)})));
    const entries = primary.map(({row, action}, index) => {
      const key = rowKey(row);
      const matched = key ? parts.flatMap(part => part.filter(item => item.key === key).map(item => item.cells)) : [];
      return {index, key, label: text([...new Set(matched.flat())].filter(cell => !new RegExp(ACTION).test(cell)).join(" · ")).slice(0, 400), target: action.target};
    });
    const signature = JSON.stringify([total, parts, entries.map(({key, target}) => [key, target?.homeworkId])]);
    return {ready: true, total, entries, sections: parts, signature, gradingLabel: gradingLabel(doc), actions: primary.map(entry => entry.action.control)};
  }
  function gradingLabel(doc) {
    for (const radio of doc.querySelectorAll("input[type='radio']:checked,[role='radio'][aria-checked='true']")) {
      const label = text(radio.closest("label")?.textContent || radio.parentElement?.textContent);
      if (/^(待批改|已批改)$/.test(label)) return label;
    }
    return "";
  }
  function scan(doc, request) {
    const {actions, ...result} = inspect(doc, request);
    return result;
  }
  function openRow(doc, {key, page, signature, index}) {
    const {actions, ...result} = inspect(doc, {key, page});
    if (!result.ready || result.signature !== signature) throw new Error("列表内容已刷新或顺序已改变，暂停以免串作业");
    const entry = result.entries[index];
    if (!entry || !actions[index]?.isConnected) throw new Error("作业详情入口已变化");
    if (entry.target) return {target: entry.target};
    actions[index].click();
    return {clicked: true};
  }
  return {parseList, pageUrl, detailUrl, scan, openRow};
});
