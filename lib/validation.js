const crypto = require('crypto');

// Base62 minus lookalike characters (0/O/o, 1/I/l) so codes are easy to read aloud.
const ALPHABET = '23456789abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ';
const DEFAULT_CODE_LENGTH = 6;
const MAX_URL_LENGTH = 2048;

const CUSTOM_CODE_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9_-]{1,22}[a-zA-Z0-9]$/;

const RESERVED_CODES = new Set([
  'api',
  'health',
  'links',
  'static',
  'assets',
  'public',
  'admin',
  '404',
  'index',
  'index.html',
  '404.html',
  'styles.css',
  'app.js',
  'config.js',
  'favicon.ico',
  'robots.txt'
]);

function isValidHostname(hostname) {
  if (!hostname || hostname.length > 253) return false;
  if (hostname === 'localhost') return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname)) {
    return hostname.split('.').every((octet) => Number(octet) <= 255);
  }
  if (hostname.startsWith('[') && hostname.endsWith(']')) return true;
  if (!hostname.includes('.')) return false;
  if (hostname.startsWith('.') || hostname.endsWith('.') || hostname.includes('..')) {
    return false;
  }

  return hostname.split('.').every((label) => {
    return label.length > 0 && label.length <= 63 && /^[a-zA-Z0-9-]+$/.test(label) && !label.startsWith('-') && !label.endsWith('-');
  });
}

function validateUrl(rawInput, ownOrigin) {
  if (typeof rawInput !== 'string') {
    return { ok: false, error: 'Please paste a URL to shorten.' };
  }

  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, error: 'Please paste a URL to shorten.' };
  }

  if (trimmed.length > MAX_URL_LENGTH) {
    return { ok: false, error: `URL is too long (max ${MAX_URL_LENGTH} characters).` };
  }

  if (/\s/.test(trimmed)) {
    return { ok: false, error: 'URLs cannot contain spaces.' };
  }

  if (!/^https?:\/\//i.test(trimmed)) {
    return { ok: false, error: 'Start the URL with http:// or https://.' };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'That does not look like a valid URL.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only http:// and https:// links are allowed.' };
  }

  if (!isValidHostname(parsed.hostname)) {
    return { ok: false, error: 'The URL is missing a valid domain name.' };
  }

  if (ownOrigin) {
    try {
      const self = new URL(ownOrigin);
      if (parsed.host === self.host) {
        return { ok: false, error: 'That link already points to this shortener.' };
      }
    } catch {
      // ignore invalid ownOrigin header values
    }
  }

  return { ok: true, value: parsed.toString() };
}

function validateCustomCode(rawCode) {
  if (rawCode === undefined || rawCode === null || rawCode === '') {
    return { ok: true, value: null };
  }

  if (typeof rawCode !== 'string') {
    return { ok: false, error: 'Custom alias must be text.' };
  }

  const trimmed = rawCode.trim();
  if (!trimmed) {
    return { ok: true, value: null };
  }

  if (trimmed.length < 3 || trimmed.length > 24) {
    return { ok: false, error: 'Custom alias must be 3 to 24 characters long.' };
  }

  if (!CUSTOM_CODE_REGEX.test(trimmed)) {
    return { ok: false, error: 'Use only letters, numbers, hyphens, or underscores (no leading/trailing symbol).' };
  }

  if (RESERVED_CODES.has(trimmed.toLowerCase())) {
    return { ok: false, error: `"${trimmed}" is reserved. Pick a different alias.` };
  }

  return { ok: true, value: trimmed };
}

function generateCode(existingLowerCodes, length = DEFAULT_CODE_LENGTH) {
  for (let attempt = 0; attempt < 12; attempt++) {
    const targetLength = attempt < 6 ? length : length + 1;
    const bytes = crypto.randomBytes(targetLength);
    let code = '';
    for (let i = 0; i < targetLength; i++) {
      code += ALPHABET[bytes[i] % ALPHABET.length];
    }
    const lower = code.toLowerCase();
    if (!RESERVED_CODES.has(lower) && !existingLowerCodes.has(lower)) {
      return code;
    }
  }
  throw new Error('Could not generate a unique short code.');
}

module.exports = {
  validateUrl,
  validateCustomCode,
  generateCode,
  RESERVED_CODES
};
