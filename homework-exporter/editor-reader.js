(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.HomeworkEditors = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  // Self-contained: Chrome serializes this read-only function into the page world.
  function captureLoadedEditors() {
    const result = [];
    function pathOf(node) {
      const parts = [];
      for (let el = node; el?.nodeType === 1; el = el.parentElement) {
        const peers = el.parentElement ? [...el.parentElement.children].filter(peer => peer.tagName === el.tagName) : [el];
        parts.unshift(el.tagName.toLowerCase() + ":nth-of-type(" + (peers.indexOf(el) + 1) + ")");
      }
      return parts.join(">");
    }
    function visible(node) {
      for (let el = node; el; el = el.parentElement) {
        const style = el.ownerDocument.defaultView.getComputedStyle(el);
        if (el.hidden || el.getAttribute("aria-hidden") === "true" || style.display === "none" || ["hidden", "collapse"].includes(style.visibility)) return false;
      }
      return true;
    }
    function visit(doc, framePath, depth) {
      const win = doc.defaultView;
      const seen = new Set();
      function read(node, kind, getValue) {
        if (!node || node.ownerDocument !== doc || !visible(node) || seen.has(node)) return;
        try {
          const value = getValue();
          if (typeof value !== "string" || !value.trim()) return;
          const truncated = value.length > 500000;
          result.push({path: framePath + pathOf(node), kind, text: value.slice(0, 500000).replace(/\r\n?/g, "\n"), complete: !truncated});
          seen.add(node);
        } catch { /* A disposed editor is left to the DOM fallback. */ }
      }
      // Read existing instances only; never create editors or models.
      for (const node of doc.querySelectorAll(".CodeMirror")) if (typeof node.CodeMirror?.getValue === "function") read(node, "CodeMirror 编辑器文本", () => node.CodeMirror.getValue());
      for (const node of doc.querySelectorAll(".cm-editor")) {
        read(node, "CodeMirror 6 编辑器文本", () => {
          const content = node.querySelector(".cm-content");
          if (!content || !visible(content)) return null;
          const editor = win.CodeMirror?.EditorView || win.EditorView;
          const view = editor?.findFromDOM?.(node) || content.cmView?.view || content.cmTile?.root?.view;
          const model = view?.state?.doc;
          if (view?.dom !== node || view.contentDOM !== content || typeof model?.length !== "number") return null;
          return model.toString();
        });
      }
      for (const node of doc.querySelectorAll(".ace_editor")) if (typeof node.env?.editor?.getValue === "function") read(node, "Ace 编辑器文本", () => node.env.editor.getValue());
      try {
        const editors = win.monaco?.editor?.getEditors?.();
        if (Array.isArray(editors)) for (const editor of editors) {
          const node = editor.getDomNode?.();
          if (node) read(node, "Monaco 编辑器文本", () => editor.getModel?.()?.getValue());
        }
      } catch { /* Older versions may not expose this API. */ }
      if (depth < 2) for (const frame of doc.querySelectorAll("iframe")) {
        if (!visible(frame)) continue;
        try { if (frame.contentDocument?.body) visit(frame.contentDocument, framePath + pathOf(frame) + "::", depth + 1); } catch { /* Cross-origin frames are not accessed. */ }
      }
    }
    visit(document, "", 0);
    return result;
  }
  return {captureLoadedEditors};
});
