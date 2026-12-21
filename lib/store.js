const fs = require('fs');
const path = require('path');

class LinkStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.links = [];
    this.writeQueue = Promise.resolve();
    this._loadSync();
  }

  _ensureDir() {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  _loadSync() {
    this._ensureDir();
    if (!fs.existsSync(this.filePath)) {
      this.links = [];
      this._persistSync();
      return;
    }

    const raw = fs.readFileSync(this.filePath, 'utf8').trim();
    if (!raw) {
      this.links = [];
      return;
    }

    const parsed = JSON.parse(raw);
    this.links = Array.isArray(parsed) ? parsed : [];
  }

  _persistSync() {
    this._ensureDir();
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.links, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.filePath);
  }

  _persist() {
    // Serialize writes and swap via temp file so concurrent requests never truncate links.json.
    const snapshot = JSON.stringify(this.links, null, 2);
    this.writeQueue = this.writeQueue.then(async () => {
      this._ensureDir();
      const tmpPath = `${this.filePath}.tmp`;
      await fs.promises.writeFile(tmpPath, snapshot, 'utf8');
      await fs.promises.rename(tmpPath, this.filePath);
    });
    return this.writeQueue;
  }

  getAll({ q = '', sort = 'newest' } = {}) {
    const query = String(q).trim().toLowerCase();
    let result = this.links;

    if (query) {
      result = result.filter((item) => {
        return (
          item.code.toLowerCase().includes(query) ||
          item.originalUrl.toLowerCase().includes(query)
        );
      });
    }

    const copy = [...result];
    if (sort === 'clicks') {
      copy.sort((a, b) => b.clicks - a.clicks || b.createdAt.localeCompare(a.createdAt));
    } else if (sort === 'oldest') {
      copy.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    } else {
      copy.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }

    return copy;
  }

  getCodeSet() {
    return new Set(this.links.map((item) => item.code.toLowerCase()));
  }

  findByCode(code) {
    const target = String(code).toLowerCase();
    return this.links.find((item) => item.code.toLowerCase() === target) || null;
  }

  async create({ code, originalUrl, isCustom = false }) {
    const record = {
      code,
      originalUrl,
      isCustom,
      clicks: 0,
      createdAt: new Date().toISOString(),
      lastClickedAt: null
    };
    this.links.push(record);
    await this._persist();
    return record;
  }

  async recordClick(code) {
    const record = this.findByCode(code);
    if (!record) return null;
    record.clicks += 1;
    record.lastClickedAt = new Date().toISOString();
    await this._persist();
    return record;
  }

  async remove(code) {
    const target = String(code).toLowerCase();
    const index = this.links.findIndex((item) => item.code.toLowerCase() === target);
    if (index === -1) return false;
    this.links.splice(index, 1);
    await this._persist();
    return true;
  }

  stats() {
    const totalClicks = this.links.reduce((sum, item) => sum + item.clicks, 0);
    return { totalLinks: this.links.length, totalClicks };
  }
}

module.exports = { LinkStore };
