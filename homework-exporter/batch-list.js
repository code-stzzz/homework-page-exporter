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
  const CELL = "td,th,[role='cell'],[role='columnheader'],[role='gridcell']";
  const ACTION = /^(批改作业|查看作业|查看详情|查看批改|查看)$/.source;
  const IDENTITY_COLUMNS = /^(学生姓名|学员姓名|单课名称|课程名称|上课时间|所属班级|提交时间)$/;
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
    return [...row.children].filter(cell => cell.matches(CELL))
      .map(cell => text(cell.getAttribute("title") || cell.textContent));
  }
  function headingsOf(table) {
    const header = table.querySelector("thead")
      || table.closest(".ant-table-body,.ant-table-body-inner")?.previousElementSibling?.querySelector("thead");
    return header?.rows.length === 1 ? columnsOf(header.rows[0]) : [];
  }
  function rowFields(row, cells, headings) {
    const columns = [...row.children].filter(cell => cell.matches(CELL));
    return cells.flatMap((value, index) => {
      const cell = columns[index];
      const label = text(cell.getAttribute("data-label") || cell.getAttribute("aria-label") || (headings.length === cells.length ? headings[index] : ""));
      return value && IDENTITY_COLUMNS.test(label) ? [[label, value]] : [];
    });
  }
  function identityOf(fields) {
    const names = new Set(fields.filter(([label]) => /^(学生|学员)姓名$/.test(label)).map(([, value]) => value));
    const other = fields.filter(([label]) => !/姓名$/.test(label));
    return names.size === 1 && other.length ? JSON.stringify([[...names][0], [...new Set(other.map(field => JSON.stringify(field)))].sort()]) : null;
  }
  function inspect(doc, request) {
    const scope = parseList(doc.location.href);
    if (!scope || scope.key !== request.key || scope.page !== request.page) throw new Error("作业列表的筛选条件或页码已变化");
    const totals = [...new Set(leaves(doc, "li,span,div", /^共\s*[\d,]+\s*条(?:记录)?$/).map(node => Number(text(node.textContent).replace(/\D/g, ""))))];
    if (totals.length !== 1 || !Number.isSafeInteger(totals[0])) return {ready: false, reason: "等待作业列表的总条数"};
    const total = totals[0];
    const needed = Math.max(0, Math.min(scope.limit, total - (scope.page - 1) * scope.limit));
    const sections = [...doc.querySelectorAll(LIST)].filter(visible).map(table => ({
      table, rows: [...table.querySelectorAll(ROW)].filter(row => row.closest(LIST) === table && !row.closest("thead")
        && visible(row) && row.querySelector("td,[role='cell'],[role='gridcell']"))
    }));
    if (total === 0 && !sections.some(({rows}) => rows.some(actionFor))) {
      return {ready: true, total, entries: [], sections: [], gradingLabel: gradingLabel(doc)};
    }
    const groups = sections.map(({rows}) => rows.map(row => ({row, action: actionFor(row)})).filter(entry => entry.action)).filter(group => group.length);
    const candidates = groups.filter(group => group.length === needed);
    if (!needed || !candidates.length) return {ready: false, total, reason: `需要本页 ${needed} 个详情入口，当前可识别 ${Math.max(0, ...groups.map(group => group.length))} 个`};
    const stableIds = group => group.map(({row, action}) => action.target?.homeworkId || rowKey(row));
    const primary = candidates[0];
    const ids = stableIds(primary);
    const idSet = new Set(ids);
    if (candidates.length > 1 && (!ids.every(Boolean) || idSet.size !== ids.length
      || candidates.some(group => new Set(stableIds(group).filter(id => idSet.has(id))).size !== idSet.size))) {
      return {ready: false, total, reason: "检测到多个无法对齐的作业操作表"};
    }
    const parts = sections.filter(({rows}) => rows.length === needed).map(({table, rows}) => {
      const headings = headingsOf(table);
      return {table, rows: rows.map(row => {
        const cells = columnsOf(row);
        return {key: rowKey(row), cells, fields: rowFields(row, cells, headings)};
      })};
    });
    const actionTable = primary[0].row.closest(LIST);
    const grid = actionTable.closest(".ant-table");
    const rows = primary.map(({row, action}, index) => {
      const key = rowKey(row);
      const matched = parts.flatMap(part => {
        const matches = key ? part.rows.filter(item => item.key === key) : [];
        if (matches.length === 1) return matches;
        const aligned = part.table === actionTable || (grid && part.table.closest(".ant-table") === grid && part.rows.every(item => !item.key));
        return aligned ? [part.rows[index]] : [];
      });
      const label = [...new Set(matched.flatMap(item => item.cells))].filter(cell => !new RegExp(ACTION).test(cell)).join(" · ").slice(0, 400);
      return {index, key, label, identity: identityOf(matched.flatMap(item => item.fields)), target: action.target};
    });
    const entries = rows.map(entry => ({
      ...entry,
      key: entry.key && rows.filter(row => row.key === entry.key).length === 1 ? entry.key : null,
      identity: entry.identity && rows.filter(row => row.identity === entry.identity).length === 1 ? entry.identity : null
    }));
    return {ready: true, total, entries, sections: parts.map(part => part.rows.map(({key, cells}) => ({key, cells}))),
      gradingLabel: gradingLabel(doc), actions: primary.map(entry => entry.action.control)};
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
  function openRow(doc, {key, page, total, entry, allowPosition = false}) {
    const {actions, ...result} = inspect(doc, {key, page});
    if (result.total !== undefined && result.total !== total) return {total: result.total};
    if (!result.ready) return {reason: result.reason};
    const id = entry.target?.homeworkId;
    const sameHomework = id ? result.entries.filter(row => row.target?.homeworkId === id) : [];
    const compatible = result.entries.filter(row => !id || !row.target || row.target.homeworkId === id);
    const sameKey = entry.key ? compatible.filter(row => row.key === entry.key) : [];
    const sameIdentity = entry.identity ? compatible.filter(row => row.identity === entry.identity) : [];
    const byKey = sameKey.length === 1 && (!entry.identity || !sameKey[0].identity || sameKey[0].identity === entry.identity);
    const matched = sameHomework.length === 1 ? sameHomework[0] : byKey ? sameKey[0] : sameIdentity.length === 1 ? sameIdentity[0] : null;
    const positioned = !matched && !id && allowPosition;
    const live = matched || (positioned ? result.entries[entry.index] : null);
    if (!live || !actions[live.index]?.isConnected) return {reason: "当前页无法唯一定位这份作业，可重试异常作业"};
    if (live.target) return {target: live.target, positioned};
    actions[live.index].click();
    return {clicked: true, positioned};
  }
  return {parseList, pageUrl, detailUrl, scan, openRow};
});
