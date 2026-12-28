/**
 * Live WYSIWYG Markdown editor built on contenteditable.
 *
 * Keeps Markdown as the canonical stored format via MarkdownLite while
 * providing Notion/Slack-style toolbar commands and live typing shortcuts.
 */
(function () {
  try {
    document.execCommand("styleWithCSS", false, false);
    document.execCommand("defaultParagraphSeparator", false, "p");
  } catch {
    // Ignored in environments without execCommand
  }

  const callbacks = new WeakMap();
  let lastFocused = null;
  let savedRange = null;

  function escapeHtml(str) {
    return MarkdownLite.escapeHtml(str);
  }

  function isEditor(node) {
    return node && node.nodeType === 1 && node.classList.contains("editor");
  }

  function getSelectionIn(el) {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return null;
    const range = sel.getRangeAt(0);
    if (!el.contains(range.commonAncestorContainer)) return null;
    return { sel, range };
  }

  function closestBlock(node, root) {
    let cur = node && node.nodeType === 3 ? node.parentElement : node;
    while (cur && cur !== root) {
      if (/^(P|DIV|H1|H2|H3|H4|H5|H6|LI|BLOCKQUOTE|PRE)$/.test(cur.tagName)) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return root;
  }

  function closestTag(node, root, tagName) {
    let cur = node && node.nodeType === 3 ? node.parentElement : node;
    while (cur && cur !== root) {
      if (cur.tagName === tagName) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  function updateEmptyState(el, md) {
    el.classList.toggle("is-empty", String(md || "").trim() === "");
  }

  function notify(el) {
    if (!el) return "";
    const md = MarkdownLite.htmlToMarkdown(el);
    updateEmptyState(el, md);
    const cb = callbacks.get(el);
    if (cb) cb(md);
    return md;
  }

  function placeCaretAtStart(el) {
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(true);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function focusEditorAtEnd(el) {
    if (!el) return;
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    lastFocused = el;
  }

  function saveRange() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) {
      savedRange = null;
      return;
    }
    const range = sel.getRangeAt(0);
    const target = lastFocused;
    if (target && target.contains(range.commonAncestorContainer)) {
      savedRange = range.cloneRange();
    } else {
      savedRange = null;
    }
  }

  function restoreRange() {
    if (!savedRange) return false;
    try {
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(savedRange);
      return true;
    } catch {
      return false;
    }
  }

  function getLastFocused() {
    if (lastFocused && document.body.contains(lastFocused)) {
      return lastFocused;
    }
    return null;
  }

  function setMarkdown(el, md) {
    if (!el) return;
    el.innerHTML = MarkdownLite.render(md);
    updateEmptyState(el, md);
  }

  function getMarkdown(el) {
    return MarkdownLite.htmlToMarkdown(el);
  }

  function normalizeTaskList(ul) {
    if (!ul) return;
    ul.classList.add("md-tasks");
    for (const li of ul.querySelectorAll(":scope > li")) {
      if (!li.hasAttribute("data-checked")) {
        li.setAttribute("data-checked", "false");
      }
    }
  }

  function toggleTaskList(el) {
    const info = getSelectionIn(el);
    if (!info) return;
    const ul = closestTag(info.range.startContainer, el, "UL");
    if (ul && ul.classList.contains("md-tasks")) {
      document.execCommand("insertUnorderedList", false, null);
      return;
    }
    if (ul) {
      normalizeTaskList(ul);
      return;
    }
    document.execCommand("insertUnorderedList", false, null);
    const afterInfo = getSelectionIn(el);
    if (afterInfo) {
      const newUl = closestTag(afterInfo.range.startContainer, el, "UL");
      normalizeTaskList(newUl);
    }
  }

  function toggleBlockTag(el, tagName) {
    const info = getSelectionIn(el);
    if (!info) return;
    const block = closestBlock(info.range.startContainer, el);
    const targetTag = tagName.toUpperCase();
    if (block !== el && block.tagName === targetTag) {
      document.execCommand("formatBlock", false, "<p>");
    } else {
      document.execCommand("formatBlock", false, `<${tagName.toLowerCase()}>`);
    }
  }

  function toggleInlineCode(el) {
    const info = getSelectionIn(el);
    if (!info) return;
    const { sel, range } = info;
    const codeEl = closestTag(range.startContainer, el, "CODE");

    if (codeEl) {
      const textNode = document.createTextNode(codeEl.textContent.replace(/\u200b/g, ""));
      codeEl.replaceWith(textNode);
      const r = document.createRange();
      r.selectNodeContents(textNode);
      r.collapse(false);
      sel.removeAllRanges();
      sel.addRange(r);
      return;
    }

    if (!range.collapsed) {
      const selected = range.toString();
      document.execCommand("insertHTML", false, `<code>${escapeHtml(selected)}</code>`);
    } else {
      document.execCommand("insertHTML", false, "<code>&#8203;</code>");
      const cur = getSelectionIn(el);
      if (cur) {
        const created = closestTag(cur.range.startContainer, el, "CODE");
        if (created && created.firstChild) {
          const r = document.createRange();
          r.setStart(created.firstChild, created.firstChild.length);
          r.collapse(true);
          cur.sel.removeAllRanges();
          cur.sel.addRange(r);
        }
      }
    }
  }

  function applyLink(el, rawUrl) {
    let url = String(rawUrl || "").trim();
    if (!url) return false;
    if (!/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(url)) {
      url = `https://${url}`;
    }
    if (!/^(https?:|mailto:)/i.test(url)) {
      return false;
    }

    el.focus();
    const restored = restoreRange();
    if (!restored) {
      focusEditorAtEnd(el);
    }

    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && !sel.getRangeAt(0).collapsed) {
      document.execCommand("createLink", false, url);
      const anchor = closestTag(sel.anchorNode, el, "A");
      if (anchor) {
        anchor.target = "_blank";
        anchor.rel = "noopener noreferrer";
      }
    } else {
      const safe = escapeHtml(url);
      document.execCommand(
        "insertHTML",
        false,
        `<a href="${safe}" target="_blank" rel="noopener noreferrer">${safe}</a>`
      );
    }

    savedRange = null;
    notify(el);
    return true;
  }

  function runCommand(name, arg, targetEl) {
    const el = targetEl || getLastFocused();
    if (!el) return;
    el.focus();

    if (name === "link") {
      applyLink(el, arg);
      return;
    }

    switch (name) {
      case "bold":
        document.execCommand("bold", false, null);
        break;
      case "italic":
        document.execCommand("italic", false, null);
        break;
      case "underline":
        document.execCommand("underline", false, null);
        break;
      case "strike":
        document.execCommand("strikeThrough", false, null);
        break;
      case "h1":
        toggleBlockTag(el, "h1");
        break;
      case "h2":
        toggleBlockTag(el, "h2");
        break;
      case "bulletList": {
        const info = getSelectionIn(el);
        const ul = info && closestTag(info.range.startContainer, el, "UL");
        if (ul && ul.classList.contains("md-tasks")) {
          ul.classList.remove("md-tasks");
          for (const li of ul.querySelectorAll(":scope > li")) {
            li.removeAttribute("data-checked");
          }
        } else {
          document.execCommand("insertUnorderedList", false, null);
        }
        break;
      }
      case "numberList":
        document.execCommand("insertOrderedList", false, null);
        break;
      case "taskList":
        toggleTaskList(el);
        break;
      case "quote":
        toggleBlockTag(el, "blockquote");
        break;
      case "codeBlock":
        toggleBlockTag(el, "pre");
        break;
      case "inlineCode":
        toggleInlineCode(el);
        break;
      case "clear":
        document.execCommand("removeFormat", false, null);
        document.execCommand("formatBlock", false, "<p>");
        break;
      default:
        return;
    }

    notify(el);
  }

  function getActiveStates(el) {
    const active = new Set();
    const target = el || getLastFocused();
    if (!target) return active;
    const info = getSelectionIn(target);
    if (!info) return active;

    try {
      if (document.queryCommandState("bold")) active.add("bold");
      if (document.queryCommandState("italic")) active.add("italic");
      if (document.queryCommandState("underline")) active.add("underline");
      if (document.queryCommandState("strikeThrough")) active.add("strike");
    } catch {
      // Ignore queryCommandState errors
    }

    const node = info.range.startContainer;
    if (closestTag(node, target, "H1")) active.add("h1");
    if (closestTag(node, target, "H2")) active.add("h2");
    if (closestTag(node, target, "OL")) active.add("numberList");
    const ul = closestTag(node, target, "UL");
    if (ul) {
      active.add(ul.classList.contains("md-tasks") ? "taskList" : "bulletList");
    }
    if (closestTag(node, target, "BLOCKQUOTE")) active.add("quote");
    if (closestTag(node, target, "PRE")) active.add("codeBlock");
    if (closestTag(node, target, "CODE")) active.add("inlineCode");

    return active;
  }

  /* ---------------- Live Markdown Typing Shortcuts ---------------- */

  function tryBlockShortcut(el) {
    const info = getSelectionIn(el);
    if (!info || !info.range.collapsed) return false;
    const { sel, range } = info;
    const block = closestBlock(range.startContainer, el);
    if (block !== el && block.tagName !== "P" && block.tagName !== "DIV") {
      return false;
    }

    const prefixRange = document.createRange();
    prefixRange.setStart(block, 0);
    prefixRange.setEnd(range.startContainer, range.startOffset);
    const prefix = prefixRange.toString().replace(/\u00a0/g, " ");

    let action = null;
    if (prefix === "# ") action = () => document.execCommand("formatBlock", false, "<h1>");
    else if (prefix === "## ") action = () => document.execCommand("formatBlock", false, "<h2>");
    else if (prefix === "### ") action = () => document.execCommand("formatBlock", false, "<h3>");
    else if (prefix === "- " || prefix === "* ") {
      action = () => document.execCommand("insertUnorderedList", false, null);
    } else if (/^\d+\.\s$/.test(prefix)) {
      action = () => document.execCommand("insertOrderedList", false, null);
    } else if (prefix === "[] " || prefix === "[ ] ") {
      action = () => toggleTaskList(el);
    } else if (prefix === "> ") {
      action = () => document.execCommand("formatBlock", false, "<blockquote>");
    } else if (prefix === "``` ") {
      action = () => document.execCommand("formatBlock", false, "<pre>");
    }

    if (!action) return false;

    sel.removeAllRanges();
    sel.addRange(prefixRange);
    document.execCommand("delete", false, null);
    action();
    return true;
  }

  function tryInlineShortcut(el) {
    const info = getSelectionIn(el);
    if (!info || !info.range.collapsed) return false;
    const { sel, range } = info;
    const node = range.startContainer;
    if (node.nodeType !== 3) return false;
    if (closestTag(node, el, "PRE") || closestTag(node, el, "CODE")) return false;

    const before = node.nodeValue.slice(0, range.startOffset);

    const patterns = [
      { re: /\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/, tag: "b", cmd: "bold" },
      { re: /~~([^~\s](?:[^~]*[^~\s])?)~~$/, tag: "s", cmd: "strikeThrough" },
      { re: /`([^`]+)`$/, tag: "code", cmd: null },
      { re: /(?:^|[\s(])(_([^_\s](?:[^_]*[^_\s])?)_)$/, tag: "i", cmd: "italic", group: 1, innerGroup: 2 },
      { re: /(?:^|[^*])(\*([^*\s](?:[^*]*[^*\s])?)\*)$/, tag: "i", cmd: "italic", group: 1, innerGroup: 2 },
    ];

    for (const p of patterns) {
      const m = before.match(p.re);
      if (!m) continue;
      const fullSpan = m[p.group || 0];
      const inner = m[p.innerGroup || 1];
      const startOffset = range.startOffset - fullSpan.length;

      const replaceRange = document.createRange();
      replaceRange.setStart(node, startOffset);
      replaceRange.setEnd(node, range.startOffset);
      sel.removeAllRanges();
      sel.addRange(replaceRange);

      if (p.tag === "code") {
        document.execCommand("insertHTML", false, `<code>${escapeHtml(inner)}</code>&#8203;`);
      } else {
        document.execCommand("insertHTML", false, `<${p.tag}>${escapeHtml(inner)}</${p.tag}>`);
        try {
          if (p.cmd && document.queryCommandState(p.cmd)) {
            document.execCommand(p.cmd, false, null);
          }
        } catch {
          // Ignore
        }
      }
      return true;
    }

    return false;
  }

  function handlePreEnter(el) {
    const info = getSelectionIn(el);
    if (!info) return false;
    const pre = closestTag(info.range.startContainer, el, "PRE");
    if (!pre) return false;

    const afterRange = document.createRange();
    afterRange.setStart(info.range.endContainer, info.range.endOffset);
    afterRange.setEnd(pre, pre.childNodes.length);
    const atEnd = afterRange.toString().length === 0;
    const fullText = pre.textContent.replace(/\u200b/g, "");

    if (atEnd && fullText.endsWith("\n")) {
      // Remove trailing empty line inside <pre> and move caret to a new <p>
      if (pre.lastChild && pre.lastChild.nodeName === "BR") {
        pre.lastChild.remove();
      } else if (pre.lastChild && pre.lastChild.nodeType === 3) {
        pre.lastChild.nodeValue = pre.lastChild.nodeValue.replace(/\n$/, "");
      }
      const p = document.createElement("p");
      p.innerHTML = "<br>";
      pre.after(p);
      placeCaretAtStart(p);
      notify(el);
      return true;
    }

    document.execCommand("insertText", false, "\n");
    notify(el);
    return true;
  }

  function attach(el, onChange, onOpenLink) {
    el.setAttribute("contenteditable", "true");
    el.setAttribute("spellcheck", "false");
    callbacks.set(el, onChange);

    el.addEventListener("focus", () => {
      lastFocused = el;
    });

    el.addEventListener("input", (e) => {
      if (e.inputType === "insertText" && (e.data === " " || e.data === "\u00a0")) {
        tryBlockShortcut(el);
      } else if (
        e.inputType === "insertText" &&
        (e.data === "*" || e.data === "_" || e.data === "~" || e.data === "`")
      ) {
        tryInlineShortcut(el);
      }
      notify(el);
    });

    el.addEventListener("keydown", (e) => {
      const mod = e.metaKey || e.ctrlKey;

      if (e.key === "Tab" && !e.shiftKey) {
        e.preventDefault();
        document.execCommand("insertText", false, "  ");
        notify(el);
        return;
      }

      if (e.key === "Enter" && !e.shiftKey) {
        const info = getSelectionIn(el);
        if (info) {
          const pre = closestTag(info.range.startContainer, el, "PRE");
          if (pre) {
            e.preventDefault();
            handlePreEnter(el);
            return;
          }
          const quote = closestTag(info.range.startContainer, el, "BLOCKQUOTE");
          if (quote && quote.textContent.trim() === "") {
            e.preventDefault();
            document.execCommand("formatBlock", false, "<p>");
            notify(el);
            return;
          }
          const ul = closestTag(info.range.startContainer, el, "UL");
          if (ul && ul.classList.contains("md-tasks")) {
            requestAnimationFrame(() => {
              const cur = getSelectionIn(el);
              if (cur) {
                const newLi = closestTag(cur.range.startContainer, el, "LI");
                if (newLi && newLi.parentElement && newLi.parentElement.classList.contains("md-tasks")) {
                  newLi.setAttribute("data-checked", "false");
                }
              }
              notify(el);
            });
          }
        }
        return;
      }

      if (mod && e.shiftKey) {
        const key = e.key.toLowerCase();
        if (key === "x") {
          e.preventDefault();
          runCommand("strike", null, el);
        } else if (e.key === "7" || e.key === "&") {
          e.preventDefault();
          runCommand("numberList", null, el);
        } else if (e.key === "8" || e.key === "*") {
          e.preventDefault();
          runCommand("bulletList", null, el);
        } else if (e.key === "9" || e.key === "(") {
          e.preventDefault();
          runCommand("taskList", null, el);
        }
        return;
      }

      if (mod && !e.shiftKey) {
        const key = e.key.toLowerCase();
        if (key === "e") {
          e.preventDefault();
          runCommand("inlineCode", null, el);
        } else if (key === "k" && onOpenLink) {
          e.preventDefault();
          onOpenLink(el);
        }
      }
    });

    el.addEventListener("paste", (e) => {
      e.preventDefault();
      const text = (e.clipboardData && e.clipboardData.getData("text/plain")) || "";
      document.execCommand("insertText", false, text);
      notify(el);
    });

    el.addEventListener("mousedown", (e) => {
      // Ctrl/Cmd+click opens links in a new tab
      const anchor = e.target.closest("a[href]");
      if (anchor && el.contains(anchor) && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        if (typeof chrome !== "undefined" && chrome.tabs && chrome.tabs.create) {
          chrome.tabs.create({ url: anchor.href });
        } else {
          window.open(anchor.href, "_blank", "noopener,noreferrer");
        }
        return;
      }

      // Click on CSS-drawn checkbox area of a task list item
      const li = e.target.closest("ul.md-tasks > li");
      if (li && el.contains(li)) {
        const rect = li.getBoundingClientRect();
        if (e.clientX < rect.left + 22) {
          e.preventDefault();
          const next = li.getAttribute("data-checked") === "true" ? "false" : "true";
          li.setAttribute("data-checked", next);
          notify(el);
        }
      }
    });
  }

  window.RichEditor = {
    attach,
    setMarkdown,
    getMarkdown,
    runCommand,
    getActiveStates,
    getLastFocused,
    focusEditorAtEnd,
    saveRange,
    restoreRange,
    isEditor,
  };
})();
