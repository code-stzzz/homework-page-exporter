/* Shared by the manually injected content script and the local DOM tests. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.HomeworkExtractor = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const clean = value => String(value || "").replace(/\s+/g, " ").trim();
  const ROOT = ".el-table,.ant-table-wrapper,.ivu-table-wrapper,table,[role='table'],[role='grid']";
  const CLONES = ".el-table__fixed,.el-table__fixed-right,.ant-table-fixed-left,.ant-table-fixed-right";

  function colorStatus(value) {
    const text = String(value || "").trim().toLowerCase();
    if (!text || text === "transparent" || text === "none") return null;
    let rgb;
    if (/^#[a-f\d]{3}$/i.test(text)) rgb = [...text.slice(1)].map(c => parseInt(c + c, 16));
    else if (/^#[a-f\d]{6}$/i.test(text)) rgb = [1, 3, 5].map(i => parseInt(text.slice(i, i + 2), 16));
    else {
      const match = text.match(/^rgba?\(\s*([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/);
      if (!match || (match[4] !== undefined && Number(match[4]) < 0.5)) return null;
      rgb = match.slice(1, 4).map(Number);
    }
    const [r, g, b] = rgb;
    if (g >= 65 && g > r * 1.18 && g > b * 1.12) return "passed";
    if (r >= 100 && r > g * 1.28 && r > b * 1.2) return "failed";
    if (Math.max(...rgb) - Math.min(...rgb) <= 24 && r >= 65 && r <= 235) return "pending";
    return null;
  }

  function textStatus(value) {
    const text = clean(value).toLowerCase();
    if (!text) return null;
    if (/^[-－—–﹣]+$/.test(text) || /^(未分配(?:给该学生)?|未布置|不需要完成|not[-_ ]?assigned)$/.test(text)) return "unassigned";
    if (/未提交|待提交|未作答|待补交|not[-_ ]?submitted|unsubmitted|pending/.test(text)) return "pending";
    if (/未通过|不通过|待订正|待修改|错误|答错|wrong|failed|incorrect/.test(text)) return "failed";
    if (/已通过|已答对|全部通过|回答正确|^正确$|^通过$|^ac$|^accepted$|^passed$|^correct$/.test(text)) return "passed";
    if (/^[✓✔✅]$/.test(text)) return "passed";
    if (/^[✗✘❌]$/.test(text)) return "failed";
    return null;
  }

  function inspectCell(cell, win, visible) {
    const visibleText = node => {
      if (node.nodeType === 3) return node.textContent;
      if (node.nodeType !== 1 || !visible(node) || node.matches("script,style,template")) return "";
      return [...node.childNodes].map(visibleText).join(" ");
    };
    const own = clean(typeof cell.innerText === "string" ? cell.innerText : visibleText(cell));
    const nodes = [cell, ...cell.querySelectorAll("*")].filter(visible);
    // A tooltip or aria-label may describe a dot; it is still page-provided evidence.
    const labels = nodes.flatMap(node => [node.getAttribute("title"), node.getAttribute("aria-label"), node.getAttribute("data-status")]).filter(Boolean);
    const accessibleStatus = labels.map(textStatus).filter(Boolean);
    const fromText = textStatus(own);
    const explicit = new Set([...accessibleStatus, ...(fromText ? [fromText] : [])]);
    if (explicit.size > 1) return {text: own, status: "unknown", evidence: "页面文字或标签含互相冲突的状态"};
    if (explicit.size === 1) return {text: own, status: [...explicit][0], evidence: clean(labels.join(" / ") || own)};
    const statuses = [];
    for (const node of nodes) {
      const style = win.getComputedStyle(node);
      const pseudo = [];
      // Only small, explicit dot/icon shapes can contribute a color. Cell backgrounds
      // and long text colors must never turn into a student's completion status.
      const rect = node.getBoundingClientRect();
      const width = rect.width || parseFloat(style.width);
      const height = rect.height || parseFloat(style.height);
      const cls = typeof node.className === "string" ? node.className : "";
      const dotClass = /(^|[\s_-])(dot|circle|status|point|badge|icon)([\s_-]|$)/i.test(cls);
      const small = width >= 3 && width <= 26 && height >= 3 && height <= 26;
      const glyph = /^[●•○◉⬤🟢🔴⚪]$/.test(clean(node.textContent));
      if (!(small || glyph || (dotClass && !width && !height)) || (node === cell && !glyph) || (clean(node.textContent).length > 2 && !small)) continue;
      const colors = [style.backgroundColor, style.fill];
      if (glyph || /icon/.test(cls) || node.tagName.toLowerCase() === "svg") colors.push(style.color);
      if (node.tagName.toLowerCase() === "circle") colors.push(node.getAttribute("fill"));
      // In browsers, status dots may be painted by ::before/::after.
      if (!/jsdom/i.test(win.navigator.userAgent)) {
        for (const kind of ["::before", "::after"]) {
          const p = win.getComputedStyle(node, kind);
          if (p.content && !["none", "normal", '""', "''"].includes(p.content)) pseudo.push(p.backgroundColor, p.color);
        }
      }
      for (const color of [...colors, ...pseudo]) {
        const status = colorStatus(color);
        if (status) statuses.push(status);
      }
    }
    // Emoji are an explicit, color-independent marker.
    if (own === "🟢") statuses.push("passed");
    if (own === "🔴") statuses.push("failed");
    if (own === "⚪") statuses.push("pending");
    const unique = [...new Set(statuses)];
    return {text: own, status: unique.length === 1 ? unique[0] : "unknown", evidence: unique.length === 1 ? "页面状态圆点颜色" : (unique.length > 1 ? "同一单元格发现多种状态颜色" : "未识别到明确状态；空白不等于未提交")};
  }

  function expandGrid(rows) {
    const grid = [];
    rows.forEach((row, ri) => {
      grid[ri] ||= [];
      let ci = 0;
      for (const cell of row) {
        while (grid[ri][ci]) ci++;
        const colspan = Math.min(100, Math.max(1, Number(cell.colSpan) || 1));
        const rowspan = Math.min(100, Math.max(1, Number(cell.rowSpan) || 1));
        for (let r = ri; r < ri + rowspan; r++) {
          grid[r] ||= [];
          for (let c = ci; c < ci + colspan; c++) grid[r][c] = cell;
        }
        ci += colspan;
      }
    });
    return grid;
  }

  function safeSource(url) {
    try { const parsed = new URL(url); return parsed.origin + parsed.pathname; }
    catch { return ""; }
  }

  function extractDocument(doc) {
    const win = doc.defaultView;
    const cache = new WeakMap();
    function visible(el) {
      if (cache.has(el)) return cache.get(el);
      const style = win.getComputedStyle(el);
      const ok = !el.hidden && el.getAttribute("aria-hidden") !== "true" && style.display !== "none" && style.visibility !== "hidden" && style.visibility !== "collapse" && (!el.parentElement || visible(el.parentElement));
      cache.set(el, ok);
      return ok;
    }
    const roots = [...doc.querySelectorAll(ROOT)].filter(el => visible(el) && !el.parentElement?.closest(ROOT) && !el.closest(CLONES));
    const tables = [];
    const warnings = [];
    for (const [index, root] of roots.entries()) {
      const rows = [...root.querySelectorAll("tr,[role='row']")].filter(row => visible(row) && !row.closest(CLONES));
      const headerRows = [];
      const bodyRows = [];
      let inBody = false;
      for (const row of rows) {
        const cells = [...row.children].filter(cell => cell.matches("th,td,[role='columnheader'],[role='cell'],[role='gridcell']") && visible(cell));
        if (!cells.length) continue;
        const isHeader = row.closest("thead") || cells.every(cell => cell.matches("th,[role='columnheader']"));
        if (isHeader && !inBody) headerRows.push(cells);
        else { inBody = true; bodyRows.push(cells); }
      }
      // Some sites use td in the first row even for headings.
      if (!headerRows.length && bodyRows.length > 1 && bodyRows[0].some(cell => /^(学生|学生姓名|姓名|学员|学员姓名)$/.test(clean(cell.textContent)))) headerRows.push(bodyRows.shift());
      if (!bodyRows.length) continue;
      const headers = expandGrid(headerRows);
      const body = expandGrid(bodyRows);
      const width = Math.max(0, ...headers.map(row => row.length), ...body.map(row => row.length));
      if (width < 2) continue;
      const columns = Array.from({length: width}, (_, ci) => {
        const unique = [...new Set(headers.map(row => row[ci]).filter(Boolean))];
        const labels = unique.map(cell => clean(cell.getAttribute("title") || cell.querySelector("[title]")?.getAttribute("title") || cell.innerText || cell.textContent)).filter(Boolean);
        return {index: ci, title: labels.join(" / ") || `第 ${ci + 1} 列`};
      });
      const cellCache = new WeakMap();
      let truncated = body.length > 500;
      const data = body.slice(0, 500).map((row, ri) => ({index: ri, cells: Array.from({length: width}, (_, ci) => {
        const cell = row[ci];
        if (!cell) return {text: "", status: "unknown", evidence: "此行缺少该单元格"};
        if (!cellCache.has(cell)) cellCache.set(cell, inspectCell(cell, win, visible));
        return cellCache.get(cell);
      })}));
      const nameIndex = columns.findIndex(c => /学生姓名|学员姓名|(^|\/)\s*(学生|姓名|学员)\s*$/.test(c.title));
      const suggestedQuestions = columns.filter(column => column.index !== nameIndex && !/序号|排名|学号|学生|姓名|班级|提交数|通过数|完成率|正确率|用时|得分|总分|操作|应做|待提交|待订正|题数/.test(column.title) && data.some(row => row.cells[column.index].status !== "unknown")).map(c => c.index);
      const caption = clean(root.querySelector("caption")?.textContent || root.getAttribute("aria-label"));
      const tableWarnings = [];
      if (truncated) tableWarnings.push("表格超过 500 行，本次仅提取前 500 行。");
      if (root.hasAttribute("aria-rowcount") || root.querySelector("[aria-rowcount]")) tableWarnings.push("页面含虚拟表格，可能仅加载了部分行。");
      tables.push({id: `table-${index}`, label: caption || `表格 ${tables.length + 1}`, columns, rows: data, nameIndex, suggestedQuestions, warnings: tableWarnings});
    }
    if (doc.querySelector("iframe")) warnings.push("页面包含 iframe；本版仅读取主页面，内嵌页面中的表格可能未提取。");
    warnings.push("本次仅记录页面当前已加载的表格；分页、筛选和滚动加载均可能影响范围。请对照页面人数核对。");
    return {schemaVersion: 1, pageTitle: doc.title, source: safeSource(doc.location.href), capturedAt: new Date().toISOString(), tables, warnings};
  }
  return {extractDocument, colorStatus, textStatus, safeSource};
});
