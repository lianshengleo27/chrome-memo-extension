/**
 * Zero-dependency, XSS-safe Markdown <-> HTML converter for the live
 * contenteditable editor.
 *
 * Model: one source line = one block (blank line = <p><br></p>).
 * Italic emits _x_ (so bold+italic emits **_x_** unambiguously); parser accepts
 * both _x_ and *x*. Underline is stored as <u>text</u>.
 */
(function () {
  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function sanitizeUrl(rawUrl) {
    const trimmed = String(rawUrl || "").trim();
    if (/^(https?:|mailto:)/i.test(trimmed)) {
      return trimmed;
    }
    return "";
  }

  function escapeMdText(str) {
    return str
      .replace(/\u200b/g, "")
      .replace(/\u00a0/g, " ")
      .replace(/\\/g, "\\\\")
      .replace(/([`*_~\[\]<])/g, "\\$1");
  }

  function renderInline(raw) {
    const tokens = [];
    function stash(html) {
      const idx = tokens.length;
      tokens.push(html);
      return `\u0000T${idx}\u0000`;
    }

    // 1. Backslash escapes
    let text = String(raw || "").replace(/\\([\\`*_~\[\]<>#-])/g, (_, ch) =>
      stash(escapeHtml(ch))
    );

    // 2. Inline code spans
    text = text.replace(/`([^`\n]+)`/g, (_, code) =>
      stash(`<code>${escapeHtml(code)}</code>`)
    );

    // 3. Escape HTML
    text = escapeHtml(text);

    // 4. Underline tag <u>...</u>
    text = text.replace(/&lt;u&gt;(.+?)&lt;\/u&gt;/g, "<u>$1</u>");

    // 5. Markdown links [label](url) & bare URLs (tokenized so underscores in URLs stay intact)
    text = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (match, label, url) => {
      const rawUrl = url.replace(/&amp;/g, "&");
      const safe = sanitizeUrl(rawUrl);
      if (!safe) return match;
      return stash(
        `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">${label}</a>`
      );
    });

    text = text.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (match, prefix, url) => {
      const safe = sanitizeUrl(url.replace(/&amp;/g, "&"));
      if (!safe) return match;
      return `${prefix}${stash(
        `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">${url}</a>`
      )}`;
    });

    // 6. Bold, strikethrough, italic (underscore and asterisk)
    text = text.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    text = text.replace(/~~(.+?)~~/g, "<del>$1</del>");
    text = text.replace(/(^|[^\w])_([^\s_](?:.*?[^\s])?)_(?!\w)/g, "$1<em>$2</em>");
    text = text.replace(/(^|[^*])\*([^\s*](?:.*?[^\s*])?)\*(?!\*)/g, "$1<em>$2</em>");

    // 7. Restore tokens (two passes in case an anchor label contained an earlier token)
    const restore = (s) =>
      s.replace(/\u0000T(\d+)\u0000/g, (_, idx) => tokens[Number(idx)] ?? "");
    text = restore(text);
    text = restore(text);
    return text;
  }

  /**
   * Render Markdown string into HTML joined with "" (no stray newlines, since
   * the editor uses white-space: pre-wrap).
   */
  function render(source) {
    const input = String(source || "").replace(/\r\n/g, "\n");
    if (input === "") {
      return "<p><br></p>";
    }

    const lines = input.split("\n");
    const out = [];
    let inCodeBlock = false;
    let codeLines = [];
    let listType = null; // "ul" | "ol" | "task"

    function closeList() {
      if (listType) {
        out.push(listType === "ol" ? "</ol>" : "</ul>");
        listType = null;
      }
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      if (/^```/.test(line.trim())) {
        closeList();
        if (inCodeBlock) {
          out.push(`<pre>${escapeHtml(codeLines.join("\n"))}</pre>`);
          inCodeBlock = false;
          codeLines = [];
        } else {
          inCodeBlock = true;
        }
        continue;
      }

      if (inCodeBlock) {
        codeLines.push(line);
        continue;
      }

      if (line.trim() === "") {
        closeList();
        out.push("<p><br></p>");
        continue;
      }

      // Horizontal rule
      if (/^(\*{3,}|-{3,})\s*$/.test(line.trim())) {
        closeList();
        out.push("<hr>");
        continue;
      }

      // Heading (#, ##, ###)
      const headingMatch = line.match(/^(#{1,3})\s+(.*)$/);
      if (headingMatch) {
        closeList();
        const level = headingMatch[1].length;
        const body = headingMatch[2] ? renderInline(headingMatch[2]) : "<br>";
        out.push(`<h${level}>${body}</h${level}>`);
        continue;
      }

      // Blockquote
      const quoteMatch = line.match(/^>\s?(.*)$/);
      if (quoteMatch) {
        closeList();
        const body = quoteMatch[1] ? renderInline(quoteMatch[1]) : "<br>";
        out.push(`<blockquote>${body}</blockquote>`);
        continue;
      }

      // Task checkbox item (flat)
      const taskMatch = line.match(/^\s*[-*]\s+\[([ xX])\]\s?(.*)$/);
      if (taskMatch) {
        if (listType !== "task") {
          closeList();
          out.push('<ul class="md-tasks">');
          listType = "task";
        }
        const checked = taskMatch[1].toLowerCase() === "x" ? "true" : "false";
        const body = taskMatch[2] ? renderInline(taskMatch[2]) : "<br>";
        out.push(`<li data-checked="${checked}">${body}</li>`);
        continue;
      }

      // Unordered list item (flat)
      const ulMatch = line.match(/^\s*[-*]\s+(.*)$/);
      if (ulMatch) {
        if (listType !== "ul") {
          closeList();
          out.push("<ul>");
          listType = "ul";
        }
        const body = ulMatch[1] ? renderInline(ulMatch[1]) : "<br>";
        out.push(`<li>${body}</li>`);
        continue;
      }

      // Ordered list item (flat)
      const olMatch = line.match(/^\s*\d+\.\s+(.*)$/);
      if (olMatch) {
        if (listType !== "ol") {
          closeList();
          out.push("<ol>");
          listType = "ol";
        }
        const body = olMatch[1] ? renderInline(olMatch[1]) : "<br>";
        out.push(`<li>${body}</li>`);
        continue;
      }

      closeList();
      out.push(`<p>${renderInline(line)}</p>`);
    }

    closeList();
    if (inCodeBlock) {
      out.push(`<pre>${escapeHtml(codeLines.join("\n"))}</pre>`);
    }

    return out.length > 0 ? out.join("") : "<p><br></p>";
  }

  /* ---------------- HTML DOM -> Markdown Serializer ---------------- */

  const BLOCK_TAGS = new Set([
    "P",
    "DIV",
    "H1",
    "H2",
    "H3",
    "H4",
    "H5",
    "H6",
    "UL",
    "OL",
    "LI",
    "BLOCKQUOTE",
    "PRE",
    "HR",
  ]);

  function hasBlockChild(el) {
    for (let child = el.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 1 && BLOCK_TAGS.has(child.tagName)) {
        return true;
      }
    }
    return false;
  }

  function wrapSegments(text, open, close) {
    if (!text) return "";
    return text
      .split("\n")
      .map((seg) => {
        if (!seg) return "";
        const m = seg.match(/^(\s*)([\s\S]*?)(\s*)$/);
        if (!m || !m[2]) return seg;
        return `${m[1]}${open}${m[2]}${close}${m[3]}`;
      })
      .join("\n");
  }

  function styleFlagsOf(el) {
    const style = el.style;
    if (!style) return {};
    const flags = {};
    const fw = style.fontWeight;
    if (fw === "bold" || fw === "bolder" || (fw && parseInt(fw, 10) >= 600)) {
      flags.bold = true;
    }
    if (style.fontStyle === "italic" || style.fontStyle === "oblique") {
      flags.italic = true;
    }
    const td = style.textDecorationLine || style.textDecoration || "";
    if (td.includes("underline")) flags.underline = true;
    if (td.includes("line-through")) flags.strike = true;
    return flags;
  }

  function applyWrappers(inner, next, ctx) {
    let out = inner;
    if (next.underline && !ctx.underline) out = wrapSegments(out, "<u>", "</u>");
    if (next.strike && !ctx.strike) out = wrapSegments(out, "~~", "~~");
    if (next.italic && !ctx.italic) out = wrapSegments(out, "_", "_");
    if (next.bold && !ctx.bold) out = wrapSegments(out, "**", "**");
    return out;
  }

  function serializeInlineNode(node, ctx) {
    if (node.nodeType === 3) {
      return escapeMdText(node.nodeValue || "");
    }
    if (node.nodeType !== 1) return "";

    const tag = node.tagName;
    if (tag === "BR") return "\n";
    if (BLOCK_TAGS.has(tag)) return "";

    if (tag === "CODE") {
      const raw = (node.textContent || "").replace(/\u200b/g, "").replace(/\u00a0/g, " ");
      if (!raw) return "";
      return `\`${raw}\``;
    }

    if (tag === "A") {
      const safe = sanitizeUrl(node.getAttribute("href") || "");
      const label = serializeInlineChildren(node, ctx);
      if (!safe) return label;
      const linkText = label || safe;
      // Avoid emitting [url](url) if user didn't add custom label text? Keep explicit if different;
      // still round-trips identically as [label](url).
      return `[${linkText}](${safe})`;
    }

    const add = {};
    if (tag === "B" || tag === "STRONG") add.bold = true;
    else if (tag === "I" || tag === "EM") add.italic = true;
    else if (tag === "U") add.underline = true;
    else if (tag === "S" || tag === "STRIKE" || tag === "DEL") add.strike = true;
    else if (tag === "SPAN" || tag === "FONT") Object.assign(add, styleFlagsOf(node));

    const nextCtx = { ...ctx, ...add };
    const inner = serializeInlineChildren(node, nextCtx);
    return applyWrappers(inner, nextCtx, ctx);
  }

  function serializeInlineChildren(parent, ctx) {
    let out = "";
    for (let child = parent.firstChild; child; child = child.nextSibling) {
      out += serializeInlineNode(child, ctx);
    }
    return out;
  }

  function splitInlineLines(str) {
    const lines = str.split("\n");
    if (lines.length > 1 && lines[lines.length - 1] === "") {
      lines.pop();
    }
    return lines;
  }

  function extractPreText(node) {
    let out = "";
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 3) {
        out += (child.nodeValue || "").replace(/\u200b/g, "").replace(/\u00a0/g, " ");
      } else if (child.nodeType === 1) {
        if (child.tagName === "BR") {
          out += "\n";
        } else if (child.tagName === "DIV" || child.tagName === "P") {
          if (out && !out.endsWith("\n")) out += "\n";
          out += extractPreText(child);
        } else {
          out += extractPreText(child);
        }
      }
    }
    return out;
  }

  function serializeList(listEl, lines) {
    const isOrdered = listEl.tagName === "OL";
    const isTasks = !isOrdered && listEl.classList.contains("md-tasks");
    let orderNum = 1;

    for (let child = listEl.firstChild; child; child = child.nextSibling) {
      if (child.nodeType !== 1) continue;

      if (child.tagName === "UL" || child.tagName === "OL") {
        serializeList(child, lines);
        continue;
      }

      if (child.tagName !== "LI") continue;

      // Gather inline parts of this LI separately from any nested lists
      const nestedLists = [];
      let inlineBuf = "";
      for (let sub = child.firstChild; sub; sub = sub.nextSibling) {
        if (sub.nodeType === 1 && (sub.tagName === "UL" || sub.tagName === "OL")) {
          nestedLists.push(sub);
        } else if (sub.nodeType === 1 && BLOCK_TAGS.has(sub.tagName)) {
          const inner = serializeInlineChildren(sub, {});
          if (inlineBuf && inner) inlineBuf += " ";
          inlineBuf += inner;
        } else {
          inlineBuf += serializeInlineNode(sub, {});
        }
      }

      const text = splitInlineLines(inlineBuf).join(" ").trimEnd();
      let prefix;
      if (isTasks) {
        const checked = child.getAttribute("data-checked") === "true";
        prefix = checked ? "- [x] " : "- [ ] ";
      } else if (isOrdered) {
        prefix = `${orderNum++}. `;
      } else {
        prefix = "- ";
      }
      lines.push(prefix + text);

      for (const nested of nestedLists) {
        serializeList(nested, lines);
      }
    }
  }

  function serializeBlockChildren(container, lines) {
    let inlineBuf = "";
    let hasInline = false;

    function flushInline() {
      if (!hasInline) return;
      const parts = splitInlineLines(inlineBuf);
      for (const part of parts) {
        lines.push(part);
      }
      inlineBuf = "";
      hasInline = false;
    }

    for (let child = container.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 3) {
        const raw = (child.nodeValue || "").replace(/\u200b/g, "");
        if (raw === "" && !hasInline) continue;
        inlineBuf += escapeMdText(raw);
        hasInline = true;
        continue;
      }
      if (child.nodeType !== 1) continue;

      const tag = child.tagName;
      if (!BLOCK_TAGS.has(tag)) {
        inlineBuf += serializeInlineNode(child, {});
        hasInline = true;
        continue;
      }

      flushInline();

      if (tag === "HR") {
        lines.push("---");
      } else if (/^H[1-6]$/.test(tag)) {
        const level = Math.min(3, Number(tag[1]));
        const text = splitInlineLines(serializeInlineChildren(child, {})).join(" ");
        lines.push(`${"#".repeat(level)} ${text}`);
      } else if (tag === "BLOCKQUOTE") {
        if (hasBlockChild(child)) {
          const innerLines = [];
          serializeBlockChildren(child, innerLines);
          if (innerLines.length === 0) lines.push("> ");
          else {
            for (const l of innerLines) lines.push(`> ${l}`);
          }
        } else {
          const qLines = splitInlineLines(serializeInlineChildren(child, {}));
          if (qLines.length === 0) lines.push("> ");
          else {
            for (const l of qLines) lines.push(`> ${l}`);
          }
        }
      } else if (tag === "PRE") {
        const raw = extractPreText(child).replace(/\r\n/g, "\n").replace(/\n$/, "");
        lines.push("```");
        if (raw !== "") {
          for (const l of raw.split("\n")) lines.push(l);
        }
        lines.push("```");
      } else if (tag === "UL" || tag === "OL") {
        serializeList(child, lines);
      } else if ((tag === "DIV" || tag === "P") && hasBlockChild(child)) {
        serializeBlockChildren(child, lines);
      } else {
        // P, DIV (inline only), stray LI
        const text = serializeInlineChildren(child, {});
        const parts = splitInlineLines(text);
        if (parts.length === 0) {
          lines.push("");
        } else {
          for (const part of parts) lines.push(part);
        }
      }
    }

    flushInline();
  }

  function htmlToMarkdown(rootEl) {
    if (!rootEl) return "";
    const lines = [];
    serializeBlockChildren(rootEl, lines);
    while (lines.length > 0 && lines[lines.length - 1] === "") {
      lines.pop();
    }
    return lines.join("\n");
  }

  function deriveTitle(note) {
    const firstLine = String((note && note.content) || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean);
    if (!firstLine) return "Untitled";
    return (
      firstLine
        .replace(/^#{1,6}\s+/, "")
        .replace(/^>\s?/, "")
        .replace(/^[-*]\s+\[[ xX]\]\s*/, "")
        .replace(/^[-*]\s+/, "")
        .replace(/^\d+\.\s+/, "")
        .replace(/\*\*/g, "")
        .replace(/~~/g, "")
        .replace(/<\/?u>/g, "")
        .replace(/`/g, "")
        .replace(/_/g, "")
        .replace(/\\(.)/g, "$1")
        .trim()
        .slice(0, 40) || "Untitled"
    );
  }

  window.MarkdownLite = {
    render,
    htmlToMarkdown,
    deriveTitle,
    escapeHtml,
  };
})();
