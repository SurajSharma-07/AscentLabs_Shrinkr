const STORAGE_KEY_API = 'shrinkr_api_url';
const STORAGE_KEY_PREVIEW = 'shrinkr_preview_links';

const RESERVED_CODES = new Set([
  'api', 'health', 'links', 'static', 'assets', 'public',
  'admin', '404', 'index', 'index.html', '404.html',
  'styles.css', 'app.js', 'config.js', 'favicon.ico', 'robots.txt'
]);

const CUSTOM_CODE_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9_-]{1,22}[a-zA-Z0-9]$/;
const PREVIEW_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ';

const el = {
  statLinks: document.getElementById('stat-links'),
  statClicks: document.getElementById('stat-clicks'),
  modeBanner: document.getElementById('mode-banner'),
  backendForm: document.getElementById('backend-form'),
  backendUrlInput: document.getElementById('backend-url-input'),
  backendResetBtn: document.getElementById('backend-reset-btn'),
  backendError: document.getElementById('backend-error'),
  backendStatus: document.getElementById('backend-status'),
  form: document.getElementById('shorten-form'),
  urlInput: document.getElementById('url-input'),
  aliasInput: document.getElementById('alias-input'),
  aliasPrefix: document.getElementById('alias-prefix'),
  submitBtn: document.getElementById('submit-btn'),
  formError: document.getElementById('form-error'),
  resultBar: document.getElementById('result-bar'),
  resultLink: document.getElementById('result-link'),
  resultCopyBtn: document.getElementById('result-copy-btn'),
  resultOpenLink: document.getElementById('result-open-link'),
  searchInput: document.getElementById('search-input'),
  sortSelect: document.getElementById('sort-select'),
  refreshBtn: document.getElementById('refresh-btn'),
  listLoading: document.getElementById('list-loading'),
  listError: document.getElementById('list-error'),
  listEmpty: document.getElementById('list-empty'),
  linksList: document.getElementById('links-list')
};

let apiBase = resolveApiBase();
let previewMode = false;
let latestCode = null;
let confirmDeleteCode = null;
let confirmTimer = null;
let searchDebounce = null;
let currentLinks = [];

function resolveApiBase() {
  const saved = (localStorage.getItem(STORAGE_KEY_API) || '').trim();
  const configured = (window.SHRINKR_API_URL || '').trim();
  return (saved || configured).replace(/\/+$/, '');
}

function isStaticHost() {
  return window.location.hostname.endsWith('.github.io');
}

function safeHref(url) {
  try {
    const parsed = new URL(url, window.location.origin);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
  } catch {
    // ignore bad URL
  }
  return '#';
}

function formatRelativeTime(iso) {
  if (!iso) return '';
  const diffSec = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (diffSec < 10) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function getAliasPrefixText() {
  if (previewMode) return '#/';
  if (apiBase) {
    try {
      return `${new URL(apiBase).host}/`;
    } catch {
      return '/';
    }
  }
  return `${window.location.host}/`;
}

function showError(node, message) {
  node.textContent = message;
  node.hidden = !message;
}

function flashCopied(button) {
  const prev = button.dataset.origLabel || button.textContent;
  button.dataset.origLabel = prev;
  button.textContent = 'Copied';
  button.classList.add('btn-copied');
  window.setTimeout(() => {
    button.textContent = prev;
    button.classList.remove('btn-copied');
  }, 1600);
}

async function copyText(text, button) {
  try {
    await navigator.clipboard.writeText(text);
    flashCopied(button);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    flashCopied(button);
  }
}

/* ---------- Browser-only preview store (used only on GitHub Pages without a backend) ---------- */

function readPreviewLinks() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PREVIEW);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writePreviewLinks(links) {
  localStorage.setItem(STORAGE_KEY_PREVIEW, JSON.stringify(links));
}

function previewShortUrl(code) {
  const base = window.location.href.split('#')[0].split('?')[0];
  return `${base}#go=${encodeURIComponent(code)}`;
}

function generatePreviewCode(links) {
  const used = new Set(links.map((item) => item.code.toLowerCase()));
  for (let attempt = 0; attempt < 12; attempt++) {
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += PREVIEW_ALPHABET[Math.floor(Math.random() * PREVIEW_ALPHABET.length)];
    }
    if (!used.has(code.toLowerCase()) && !RESERVED_CODES.has(code.toLowerCase())) {
      return code;
    }
  }
  return `s${Date.now().toString(36)}`;
}

function validatePreviewInput(url, customCode, existing) {
  const trimmed = url.trim();
  if (!trimmed) return { error: 'Please paste a URL to shorten.' };
  if (!/^https?:\/\//i.test(trimmed)) return { error: 'Start the URL with http:// or https://.' };
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { error: 'That does not look like a valid URL.' };
  }
  if (!parsed.hostname.includes('.') && parsed.hostname !== 'localhost') {
    return { error: 'The URL is missing a valid domain name.' };
  }

  const alias = customCode.trim();
  if (alias) {
    if (alias.length < 3 || alias.length > 24) {
      return { error: 'Custom alias must be 3 to 24 characters long.' };
    }
    if (!CUSTOM_CODE_REGEX.test(alias)) {
      return { error: 'Use only letters, numbers, hyphens, or underscores (no leading/trailing symbol).' };
    }
    if (RESERVED_CODES.has(alias.toLowerCase())) {
      return { error: `"${alias}" is reserved. Pick a different alias.` };
    }
    if (existing.some((item) => item.code.toLowerCase() === alias.toLowerCase())) {
      return { error: `"${alias}" is already taken. Try another alias.` };
    }
  }

  return { originalUrl: parsed.toString(), alias: alias || null };
}

function previewListLinks(q, sort) {
  const all = readPreviewLinks();
  const term = q.trim().toLowerCase();
  let filtered = all;
  if (term) {
    filtered = all.filter((item) => {
      return item.code.toLowerCase().includes(term) || item.originalUrl.toLowerCase().includes(term);
    });
  }
  const sorted = [...filtered];
  if (sort === 'clicks') {
    sorted.sort((a, b) => b.clicks - a.clicks || b.createdAt.localeCompare(a.createdAt));
  } else if (sort === 'oldest') {
    sorted.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } else {
    sorted.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  return {
    links: sorted.map((item) => ({ ...item, shortUrl: previewShortUrl(item.code) })),
    stats: {
      totalLinks: all.length,
      totalClicks: all.reduce((sum, item) => sum + item.clicks, 0)
    }
  };
}

function handlePreviewHashRedirect() {
  const hash = window.location.hash || '';
  if (!hash.startsWith('#go=')) return false;
  const code = decodeURIComponent(hash.slice(4));
  const links = readPreviewLinks();
  const match = links.find((item) => item.code.toLowerCase() === code.toLowerCase());
  if (!match) return false;
  match.clicks += 1;
  match.lastClickedAt = new Date().toISOString();
  writePreviewLinks(links);
  const target = safeHref(match.originalUrl);
  if (target !== '#') {
    window.location.replace(target);
    return true;
  }
  return false;
}

/* ---------- API helpers ---------- */

async function requestJson(path, options = {}) {
  const res = await fetch(`${apiBase}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new Error((data && data.error) || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

async function detectMode() {
  el.backendUrlInput.value = apiBase;
  el.backendResetBtn.hidden = !localStorage.getItem(STORAGE_KEY_API);

  if (isStaticHost() && !apiBase) {
    previewMode = true;
    el.modeBanner.hidden = false;
    el.backendStatus.textContent = 'Preview mode (browser only)';
    el.backendStatus.className = 'status-text status-warn';
    el.aliasPrefix.textContent = getAliasPrefixText();
    return;
  }

  try {
    await requestJson('/api/health');
    previewMode = false;
    el.modeBanner.hidden = !isStaticHost();
    el.backendStatus.textContent = apiBase ? `Connected: ${new URL(apiBase).host}` : 'Backend connected';
    el.backendStatus.className = 'status-text status-ok';
  } catch {
    if (isStaticHost()) {
      previewMode = true;
      el.modeBanner.hidden = false;
      el.backendStatus.textContent = 'Server unreachable — preview mode';
      el.backendStatus.className = 'status-text status-warn';
    } else {
      previewMode = false;
      el.backendStatus.textContent = 'Backend offline';
      el.backendStatus.className = 'status-text status-warn';
    }
  }
  el.aliasPrefix.textContent = getAliasPrefixText();
}

/* ---------- Rendering ---------- */

function updateStats(stats) {
  el.statLinks.textContent = String(stats.totalLinks ?? 0);
  el.statClicks.textContent = String(stats.totalClicks ?? 0);
}

function renderLinks(links, stats) {
  currentLinks = links;
  updateStats(stats);

  el.listLoading.hidden = true;
  el.listError.hidden = true;
  el.linksList.replaceChildren();

  if (links.length === 0) {
    const q = el.searchInput.value.trim();
    el.listEmpty.textContent = q
      ? `No links match "${q}".`
      : 'No links yet. Paste a URL above to create your first one.';
    el.listEmpty.hidden = false;
    return;
  }

  el.listEmpty.hidden = true;

  for (const item of links) {
    const li = document.createElement('li');
    li.className = 'link-row';
    if (latestCode && item.code.toLowerCase() === latestCode.toLowerCase()) {
      li.classList.add('is-new');
    }

    const info = document.createElement('div');
    info.className = 'link-info';

    const top = document.createElement('div');
    top.className = 'link-top';

    const shortA = document.createElement('a');
    shortA.className = 'short-link';
    shortA.href = safeHref(item.shortUrl);
    shortA.target = '_blank';
    shortA.rel = 'noopener noreferrer';
    shortA.textContent = `/${item.code}`;
    shortA.addEventListener('click', () => {
      if (previewMode) {
        window.setTimeout(loadLinks, 250);
      } else {
        window.setTimeout(loadLinks, 700);
      }
    });
    top.appendChild(shortA);

    if (item.isCustom) {
      const badge = document.createElement('span');
      badge.className = 'tag-custom';
      badge.textContent = 'custom';
      top.appendChild(badge);
    }

    const meta = document.createElement('span');
    meta.className = 'link-meta';
    meta.textContent = formatRelativeTime(item.createdAt);
    meta.title = new Date(item.createdAt).toLocaleString();
    top.appendChild(meta);

    const origA = document.createElement('a');
    origA.className = 'original-url mono';
    origA.href = safeHref(item.originalUrl);
    origA.target = '_blank';
    origA.rel = 'noopener noreferrer';
    origA.textContent = item.originalUrl;
    origA.title = item.originalUrl;

    info.append(top, origA);

    const right = document.createElement('div');
    right.className = 'link-right';

    const clicks = document.createElement('span');
    clicks.className = 'click-badge';
    clicks.title = item.lastClickedAt
      ? `Last clicked ${new Date(item.lastClickedAt).toLocaleString()}`
      : 'No clicks yet';

    const countNum = document.createElement('strong');
    countNum.textContent = String(item.clicks);
    const countLabel = document.createElement('span');
    countLabel.className = 'click-badge-label';
    countLabel.textContent = item.clicks === 1 ? 'click' : 'clicks';
    clicks.append(countNum, countLabel);

    const actions = document.createElement('div');
    actions.className = 'row-actions';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn btn-secondary btn-sm';
    copyBtn.textContent = 'Copy';
    copyBtn.addEventListener('click', () => copyText(item.shortUrl, copyBtn));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    const isConfirming = confirmDeleteCode === item.code;
    delBtn.className = isConfirming
      ? 'btn btn-sm btn-danger-confirm'
      : 'btn btn-ghost btn-sm btn-delete';
    delBtn.textContent = isConfirming ? 'Confirm?' : 'Delete';
    delBtn.addEventListener('click', () => handleDeleteClick(item.code));

    actions.append(copyBtn, delBtn);
    right.append(clicks, actions);
    li.append(info, right);
    el.linksList.appendChild(li);
  }
}

async function loadLinks() {
  const q = el.searchInput.value.trim();
  const sort = el.sortSelect.value;

  if (currentLinks.length === 0) {
    el.listLoading.hidden = false;
    el.listEmpty.hidden = true;
    el.listError.hidden = true;
  }

  try {
    if (previewMode) {
      const data = previewListLinks(q, sort);
      renderLinks(data.links, data.stats);
      return;
    }

    const params = new URLSearchParams({ sort });
    if (q) params.set('q', q);
    const data = await requestJson(`/api/links?${params.toString()}`);
    renderLinks(data.links, data.stats);
  } catch (err) {
    el.listLoading.hidden = true;
    el.listEmpty.hidden = true;
    el.listError.textContent = err.message || 'Could not load links from the server.';
    el.listError.hidden = false;
  }
}

function showCreatedResult(link) {
  latestCode = link.code;
  el.resultLink.href = safeHref(link.shortUrl);
  el.resultLink.textContent = link.shortUrl;
  el.resultOpenLink.href = safeHref(link.shortUrl);
  el.resultBar.hidden = false;
  el.resultCopyBtn.onclick = () => copyText(link.shortUrl, el.resultCopyBtn);
  el.resultOpenLink.onclick = () => {
    window.setTimeout(loadLinks, previewMode ? 250 : 700);
  };
}

async function handleDeleteClick(code) {
  if (confirmDeleteCode !== code) {
    confirmDeleteCode = code;
    renderLinks(currentLinks, {
      totalLinks: Number(el.statLinks.textContent) || currentLinks.length,
      totalClicks: Number(el.statClicks.textContent) || 0
    });
    window.clearTimeout(confirmTimer);
    confirmTimer = window.setTimeout(() => {
      confirmDeleteCode = null;
      loadLinks();
    }, 3000);
    return;
  }

  window.clearTimeout(confirmTimer);
  confirmDeleteCode = null;

  try {
    if (previewMode) {
      const remaining = readPreviewLinks().filter((item) => item.code !== code);
      writePreviewLinks(remaining);
    } else {
      await requestJson(`/api/links/${encodeURIComponent(code)}`, { method: 'DELETE' });
    }
    if (latestCode === code) {
      latestCode = null;
      el.resultBar.hidden = true;
    }
    await loadLinks();
  } catch (err) {
    showError(el.formError, err.message || 'Could not delete link.');
  }
}

/* ---------- Events ---------- */

el.form.addEventListener('submit', async (event) => {
  event.preventDefault();
  showError(el.formError, '');

  const url = el.urlInput.value;
  const customCode = el.aliasInput.value;

  el.submitBtn.disabled = true;
  el.submitBtn.textContent = 'Shortening...';

  try {
    let created;
    if (previewMode) {
      const all = readPreviewLinks();
      const check = validatePreviewInput(url, customCode, all);
      if (check.error) {
        throw new Error(check.error);
      }
      const code = check.alias || generatePreviewCode(all);
      const record = {
        code,
        originalUrl: check.originalUrl,
        isCustom: Boolean(check.alias),
        clicks: 0,
        createdAt: new Date().toISOString(),
        lastClickedAt: null
      };
      all.push(record);
      writePreviewLinks(all);
      created = { ...record, shortUrl: previewShortUrl(code) };
    } else {
      created = await requestJson('/api/links', {
        method: 'POST',
        body: JSON.stringify({ url, customCode })
      });
    }

    el.urlInput.value = '';
    el.aliasInput.value = '';
    showCreatedResult(created);
    await loadLinks();
  } catch (err) {
    showError(el.formError, err.message || 'Could not shorten that link.');
    el.urlInput.focus();
  } finally {
    el.submitBtn.disabled = false;
    el.submitBtn.textContent = 'Shorten link';
  }
});

el.searchInput.addEventListener('input', () => {
  window.clearTimeout(searchDebounce);
  searchDebounce = window.setTimeout(loadLinks, 140);
});

el.sortSelect.addEventListener('change', loadLinks);
el.refreshBtn.addEventListener('click', loadLinks);

el.backendForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  showError(el.backendError, '');
  const raw = el.backendUrlInput.value.trim().replace(/\/+$/, '');
  if (!raw) {
    showError(el.backendError, 'Enter the full https:// URL of your deployed Shrinkr server.');
    return;
  }
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('bad protocol');
    }
  } catch {
    showError(el.backendError, 'Enter a valid http:// or https:// server URL.');
    return;
  }
  localStorage.setItem(STORAGE_KEY_API, raw);
  apiBase = raw;
  await detectMode();
  await loadLinks();
});

el.backendResetBtn.addEventListener('click', async () => {
  localStorage.removeItem(STORAGE_KEY_API);
  apiBase = resolveApiBase();
  showError(el.backendError, '');
  await detectMode();
  await loadLinks();
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !previewMode) {
    loadLinks();
  }
});

/* ---------- Init ---------- */

if (!handlePreviewHashRedirect()) {
  detectMode().then(loadLinks);
}
