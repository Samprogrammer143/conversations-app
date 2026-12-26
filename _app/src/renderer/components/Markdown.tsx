// Claude's replies as Markdown: prose at a 560 px measure, code blocks and
// tables the full 720 px column. Raw HTML in a transcript is shown as text.
import { memo, useMemo } from "react";
import MarkdownIt from "markdown-it";
import hljs from "highlight.js/lib/core";
import typescript from "highlight.js/lib/languages/typescript";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import bash from "highlight.js/lib/languages/bash";
import powershell from "highlight.js/lib/languages/powershell";
import python from "highlight.js/lib/languages/python";
import css from "highlight.js/lib/languages/css";
import xml from "highlight.js/lib/languages/xml";
import sql from "highlight.js/lib/languages/sql";
import yaml from "highlight.js/lib/languages/yaml";
import diff from "highlight.js/lib/languages/diff";
import markdownLang from "highlight.js/lib/languages/markdown";
import { ICONS } from "../icons/icons";

hljs.registerLanguage("typescript", typescript);
hljs.registerLanguage("javascript", javascript);
hljs.registerLanguage("json", json);
hljs.registerLanguage("bash", bash);
hljs.registerLanguage("powershell", powershell);
hljs.registerLanguage("python", python);
hljs.registerLanguage("css", css);
hljs.registerLanguage("xml", xml);
hljs.registerLanguage("sql", sql);
hljs.registerLanguage("yaml", yaml);
hljs.registerLanguage("diff", diff);
hljs.registerLanguage("markdown", markdownLang);
const ALIASES: Record<string, string> = { ts: "typescript", tsx: "typescript", js: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript", sh: "bash", shell: "bash", zsh: "bash", ps1: "powershell", pwsh: "powershell", py: "python", html: "xml", svg: "xml", yml: "yaml", md: "markdown" };

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const copyIcon = `<svg class="icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS.copy}</svg>`;

export function highlight(code: string, lang?: string | null): string {
  const l = lang ? ALIASES[lang.toLowerCase()] ?? lang.toLowerCase() : null;
  try {
    if (l && hljs.getLanguage(l)) return hljs.highlight(code, { language: l, ignoreIllegals: true }).value;
  } catch {}
  return escapeHtml(code);
}

const md = new MarkdownIt({ html: false, linkify: true, breaks: false, typographer: false });
md.renderer.rules.fence = (tokens, idx) => {
  const t = tokens[idx];
  const info = (t.info || "").trim();
  const lang = info.split(/\s+/)[0] || "";
  const name = info.includes(":") ? info.split(":").slice(1).join(":") : lang;
  const code = t.content.replace(/\n$/, "");
  return `<div class="code-block"><div class="code-head"><span class="name">${escapeHtml(name || "code")}</span><button type="button" class="icon-btn" data-copy aria-label="Copy code" title="Copy code">${copyIcon}</button></div><pre class="code-body"><code>${highlight(code, lang)}</code></pre></div>`;
};
md.renderer.rules.code_block = md.renderer.rules.fence;
md.renderer.rules.table_open = () => '<div class="table-wrap"><table>';
md.renderer.rules.table_close = () => "</table></div>";
const defaultLink = md.renderer.rules.link_open ?? ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));
md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  tokens[idx].attrSet("target", "_blank");
  tokens[idx].attrSet("rel", "noreferrer");
  return defaultLink(tokens, idx, options, env, self);
};

// A markdown image: the chat shows a local one under the reply (read from the file, see
// InlineImages), and never fetches one from the web by itself, so a web image is a link.
const defaultImage = md.renderer.rules.image!;
md.renderer.rules.image = (tokens, idx, options, env, self) => {
  const t = tokens[idx];
  const src = String(t.attrGet("src") ?? "");
  if (/^data:image\//i.test(src)) return defaultImage(tokens, idx, options, env, self);
  const alt = t.content.trim() || src.split(/[\\/]/).pop() || "Image";
  if (/^https?:\/\//i.test(src)) return `<a href="${escapeHtml(src)}" target="_blank" rel="noreferrer">${escapeHtml(alt)}</a>`;
  return `<span class="md-image-ref">${escapeHtml(alt)}</span>`;
};

const cache = new Map<string, string>();
export function renderMarkdown(text: string): string {
  const hit = cache.get(text);
  if (hit) return hit;
  const html = md.render(text);
  if (cache.size > 2000) cache.clear();
  cache.set(text, html);
  return html;
}

/**
 * What is still open at the end of words being written is closed for now: "**bo" shows as a bold "bo",
 * not as asterisks that go away a moment later.
 */
export function closeOpen(text: string): string {
  // In code still being written (it can have empty lines), a mark is only a character.
  let fence = "";
  for (const m of text.matchAll(/^ {0,3}(`{3,}|~{3,})(.*)$/gm)) {
    if (!fence) fence = m[1];
    else if (m[1][0] === fence[0] && m[1].length >= fence.length && !m[2].trim()) fence = "";
  }
  if (fence) return text;
  const at = text.lastIndexOf("\n\n") + 1;
  const tail = text.slice(at);
  if (/^ {0,3}(```|~~~)/m.test(tail)) return text;
  if ((tail.match(/`/g) ?? []).length % 2) return tail.endsWith("`") ? text.slice(0, -1) : `${text}\``;
  const plain = tail.replace(/`[^`]*`/g, "");
  if ((plain.match(/\*\*/g) ?? []).length % 2) return /\*\*$/.test(tail) ? text.slice(0, -2) : tail.endsWith("*") ? `${text}*` : /\s$/.test(tail) ? `${text.trimEnd()}**` : `${text}**`;
  return /(^|\s)\*$/.test(tail) ? text.slice(0, -1) : text;
}

/** The text's top-level blocks (paragraphs, lists, code…), each with its source, and drawn only when asked for. */
export function renderBlocks(text: string, writing: boolean): { src: string; html: () => string }[] {
  const src = writing ? closeOpen(text) : text;
  const env = {};
  const tokens = md.parse(src, env);
  const lines = src.split("\n");
  const out: { src: string; html: () => string }[] = [];
  for (let i = 0; i < tokens.length; ) {
    let j = i;
    for (let depth = 0; j < tokens.length; ) {
      depth += tokens[j++].nesting;
      if (depth <= 0) break;
    }
    const part = tokens.slice(i, j);
    const [from, to] = part[0].map ?? [0, lines.length];
    out.push({ src: `${part[0].type}:${lines.slice(from, to).join("\n")}`, html: () => md.renderer.render(part, md.options, env) });
    i = j;
  }
  return out;
}

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const html = useMemo(() => renderMarkdown(text), [text]);
  return <div className="prose selectable" dangerouslySetInnerHTML={{ __html: html }} />;
});
