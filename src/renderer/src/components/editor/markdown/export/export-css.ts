// Export needs paper layouts without sticky chrome or hover affordances; keep it independent of live app styles.
export const EXPORT_CSS = `
* { box-sizing: border-box; }

html, body {
  margin: 0;
  padding: 0;
  background: #ffffff;
  color: #1f2328;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial,
    sans-serif, "Apple Color Emoji", "Segoe UI Emoji";
  font-size: 14px;
  line-height: 1.6;
}

.apimes-export-root {
  padding: 0;
  max-width: 100%;
}

.apimes-export-root h1,
.apimes-export-root h2,
.apimes-export-root h3,
.apimes-export-root h4,
.apimes-export-root h5,
.apimes-export-root h6 {
  font-weight: 600;
  line-height: 1.25;
  margin-top: 1.5em;
  margin-bottom: 0.5em;
}

.apimes-export-root h1 { font-size: 1.9em; }
.apimes-export-root h2 { font-size: 1.5em; }
.apimes-export-root h3 { font-size: 1.25em; }
.apimes-export-root h4 { font-size: 1em; }

.apimes-export-root p,
.apimes-export-root blockquote,
.apimes-export-root ul,
.apimes-export-root ol,
.apimes-export-root pre,
.apimes-export-root table {
  margin-top: 0;
  margin-bottom: 1em;
}

.apimes-export-root a {
  color: #0969da;
  text-decoration: underline;
}

.apimes-export-root blockquote {
  padding: 0 1em;
  color: #57606a;
  border-left: 0.25em solid #d0d7de;
}

.apimes-export-root [data-callout] {
  margin: 0 0 1em;
  padding: 0 1em;
  border-left: 0.25em solid var(--callout);
}

.apimes-export-root [data-callout] > :first-child {
  display: flex;
  align-items: center;
  gap: 0.4em;
  margin-bottom: 0.25em;
  color: var(--callout);
  font-weight: 600;
}

.apimes-export-root [data-callout] > :first-child svg { width: 1em; height: 1em; }

.apimes-export-root [data-callout="note"] { --callout: #0969da; }
.apimes-export-root [data-callout="tip"] { --callout: #1a7f37; }
.apimes-export-root [data-callout="important"] { --callout: #8250df; }
.apimes-export-root [data-callout="warning"] { --callout: #9a6700; }
.apimes-export-root [data-callout="caution"] { --callout: #cf222e; }

.apimes-export-root code,
.apimes-export-root pre {
  font-family: "SF Mono", Menlo, Consolas, "Liberation Mono", monospace;
  font-size: 0.9em;
}

.apimes-export-root code {
  background: #f6f8fa;
  padding: 0.2em 0.4em;
  border-radius: 4px;
}

.apimes-export-root pre {
  background: #f6f8fa;
  padding: 12px 16px;
  border-radius: 6px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
}

.apimes-export-root pre code {
  background: transparent;
  padding: 0;
  border-radius: 0;
  font-size: inherit;
}

.apimes-export-root table {
  border-collapse: collapse;
  width: 100%;
}

.apimes-export-root th,
.apimes-export-root td {
  border: 1px solid #d0d7de;
  padding: 6px 12px;
  text-align: left;
}

.apimes-export-root th { background: #f6f8fa; }

.apimes-export-root img,
.apimes-export-root svg {
  max-width: 100%;
  height: auto;
}

.apimes-export-root ul,
.apimes-export-root ol { padding-left: 2em; }

.apimes-export-root li { margin: 0.25em 0; }

.apimes-export-root input[type="checkbox"] {
  margin-right: 0.4em;
}

.apimes-export-root hr {
  border: 0;
  border-top: 1px solid #d0d7de;
  margin: 1.5em 0;
}

/* Why: the export subtree selection already excludes the big chrome (toolbar,
   search bar, etc.), but in-document affordances like the code-copy button
   and preview annotation controls can still leak. Hide the well-known
   offenders as a belt-and-suspenders defense on top of DOM scrubbing. */
.code-block-copy-btn,
.markdown-preview-search,
.markdown-annotation-controls,
.rich-markdown-toolbar,
[data-apimes-export-hide] {
  display: none !important;
}

.code-block-wrapper { position: static !important; }

@media print {
  pre, code, table, img, svg { page-break-inside: avoid; }
  h1, h2, h3, h4, h5, h6 { page-break-after: avoid; }
}
`
