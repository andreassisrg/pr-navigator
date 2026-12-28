import type { Check, CheckState } from '../github/checks';
import type { PullRequestState } from '../github/client';
import { plainText } from '../plainText';
import { describeChecks, stateLabels } from './summary';

/** The address when it is a plain https one, which is all that a link from GitHub may open. */
export function httpsUrl(text: string | undefined): string | undefined {
  if (!text || !URL.canParse(text)) return undefined;
  const { protocol, username, password, href } = new URL(text);
  return protocol === 'https:' && !username && !password ? href : undefined;
}

const plainTags = new Set([
  'p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'b', 'em', 'i', 'del', 's', 'ins', 'sub', 'sup', 'blockquote',
  'code', 'pre', 'kbd', 'samp', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'details', 'summary',
  'div', 'span',
]);
const imageHosts = /^https:\/\/(?:[\w-]+\.)*githubusercontent\.com\//i;
const tagPattern = /<(\/?)([a-z][a-z0-9-]*)((?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>/gi;
const attributePattern = /([^\s"'<>/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;

/**
 * Rebuilds the HTML that GitHub rendered from known tags only, without any of its attributes except
 * https links and images that GitHub itself serves. Everything else becomes text or is dropped.
 */
export function sanitizeHtml(html: string): string {
  let result = '';
  let end = 0;
  for (const match of html.matchAll(tagPattern)) {
    result += escapeText(html.slice(end, match.index)) + rebuildTag(match);
    end = match.index + match[0].length;
  }
  return result + escapeText(html.slice(end));
}

function rebuildTag([, slash, rawName = '', rawAttributes = '']: RegExpMatchArray): string {
  const name = rawName.toLowerCase();
  if (plainTags.has(name)) return `<${slash}${name}>`;
  if (name === 'a' && slash) return '</a>';
  const attributes = new Map([...rawAttributes.matchAll(attributePattern)].map(
    ([, key = '', double, single, bare]) => [key.toLowerCase(), escapeQuotes(double ?? single ?? bare ?? '')]));
  if (name === 'a') {
    const href = attributes.get('href') ?? '';
    return /^https:\/\//i.test(href) ? `<a href="${href}" title="${href}">` : '<a>';
  }
  if (name === 'img') {
    const src = attributes.get('src') ?? '';
    const alt = attributes.get('alt') ?? '';
    return imageHosts.test(src) ? `<img src="${src}" alt="${alt}">` : alt && `[${alt}]`;
  }
  if (name === 'input' && attributes.get('type') === 'checkbox') return /\schecked\b/i.test(rawAttributes) ? '&#9745; ' : '&#9744; ';
  return '';
}

/** The text already has its entities, so only what could still open a tag changes. */
function escapeText(text: string): string {
  return text.replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function escapeQuotes(text: string): string {
  return escapeText(text).replaceAll('"', '&quot;');
}

const style = `
  body { max-width: 860px; margin: 0 auto; padding: 8px 24px 32px; color: var(--vscode-editor-foreground);
    background: var(--vscode-editor-background); font: var(--vscode-font-size)/1.6 var(--vscode-font-family); overflow-wrap: anywhere; }
  h1, h2 { padding-bottom: 4px; border-bottom: 1px solid var(--vscode-widget-border, transparent); font-weight: 600; }
  a { color: var(--vscode-textLink-foreground); }
  a:not([href]) { color: inherit; }
  img { max-width: 100%; }
  code, pre, kbd { font-family: var(--vscode-editor-font-family); background: var(--vscode-textCodeBlock-background); border-radius: 3px; }
  code, kbd { padding: 1px 4px; }
  pre { padding: 12px; overflow: auto; overflow-wrap: normal; }
  pre code { padding: 0; }
  blockquote { margin-inline: 0; padding-inline-start: 12px; border-inline-start: 4px solid var(--vscode-textBlockQuote-border); }
  table { border-collapse: collapse; }
  th, td { padding: 4px 10px; border: 1px solid var(--vscode-widget-border, currentColor); }
  .quiet { color: var(--vscode-descriptionForeground); }
  header { margin-bottom: 24px; padding-bottom: 8px; border-bottom: 1px solid var(--vscode-widget-border, transparent); }
  header h1 { border: 0; margin-bottom: 8px; }
  header p { margin: 8px 0; }
  .state { display: inline-block; padding: 1px 10px; border: 1px solid currentColor; border-radius: 12px; font-weight: 600; margin-right: 6px; }
  .open, .success { color: var(--vscode-charts-green); }
  .closed, .failure { color: var(--vscode-charts-red); }
  .merged { color: var(--vscode-charts-purple); }
  .pending { color: var(--vscode-charts-yellow); }
  .checks { margin-top: 24px; padding-top: 12px; border-top: 1px solid var(--vscode-widget-border, transparent); }
  .checks summary { cursor: pointer; font-weight: 600; }
  .checks ul { padding: 0; list-style: none; }
`;

export interface PullRequestPage {
  /** This and the other names are plain text. */
  title: string;
  url: string;
  state: PullRequestState;
  author: string;
  base: string;
  head: string;
  merge?: string;
  checks: readonly Check[];
  checksState: CheckState | 'none';
  /** Rendered by GitHub. Untrusted. */
  descriptionHtml: string;
}

const marks: Record<CheckState, string> = { failure: '&#10007;', pending: '&#9679;', neutral: '&#8211;', success: '&#10003;' };
const stateNames: Record<CheckState, string> = { failure: 'Failed', pending: 'Pending', neutral: 'Neutral', success: 'Passed' };

/** A page that can run nothing and reach nothing but GitHub's image servers. */
export function pullRequestPage(page: PullRequestPage, nonce: string): string {
  const { title, url, state, author, base, head, merge, checks, checksState, descriptionHtml } = page;
  const csp = `default-src 'none'; img-src https://*.githubusercontent.com; style-src 'nonce-${nonce}'; form-action 'none'; base-uri 'none'`;
  const description = descriptionHtml.trim() ? sanitizeHtml(descriptionHtml) : '<p class="quiet">No description provided.</p>';
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<title>${plain(title)}</title>
<style nonce="${nonce}">${style}</style>
</head>
<body>
<header>
<h1>${plain(title)}</h1>
<p><span class="state ${state}">${stateLabels[state]}</span> <strong>${plain(author)}</strong> &middot; <code>${plain(base)}</code> &larr; <code>${plain(head)}</code></p>
${merge ? `<p class="quiet">${plain(merge)}.</p>` : ''}
<p>${link(url, 'Open on GitHub')}</p>
</header>
<main>
${description}
</main>
${checks.length > 0 ? `<details class="checks"${checksState === 'failure' ? ' open' : ''}><summary>Checks: ${plain(describeChecks(checks)?.detail ?? '')}</summary>
<ul>${checks.map(checkRow).join('')}</ul></details>` : ''}
</body>
</html>`;
}

function checkRow({ name, state, detail, url }: Check): string {
  return `<li><span class="${state}" role="img" aria-label="${stateNames[state]}">${marks[state]}</span> ${link(url, name)} <span class="quiet">${plain(detail)}</span></li>`;
}

function link(url: string | undefined, text: string): string {
  const safe = httpsUrl(url);
  return safe ? `<a href="${escapeQuotes(safe.replaceAll('&', '&amp;'))}">${plain(text)}</a>` : plain(text);
}

function plain(text: string): string {
  return escapeText(plainText(text).replaceAll('&', '&amp;'));
}
