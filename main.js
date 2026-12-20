const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const https = require('https');
const { execFile } = require('child_process');

const smokePath = process.env.FSM_SMOKE || '';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const TYPE_LABELS = {
  movie: 'Film',
  tvSeries: 'Series',
  tvMiniSeries: 'Mini-series',
  tvMovie: 'TV film',
};

function fetchJson(url, timeoutMs = 6000) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': UA, 'Accept': 'application/json' } }, res => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error('HTTP ' + res.statusCode));
        return;
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', c => {
        body += c;
        if (body.length > 2e6) req.destroy(new Error('Response too large'));
      });
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch (e) { reject(e); }
      });
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

// Letterboxd rejects Node's TLS/header fingerprint with 403; system curl gets through.
function curlText(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const args = ['-fsSL', '--max-time', '10', '-A', UA];
    for (const [k, v] of Object.entries(headers)) args.push('-H', k + ': ' + v);
    args.push(url);
    execFile('curl.exe', args, { maxBuffer: 4 * 1024 * 1024, windowsHide: true, encoding: 'utf8' }, (err, stdout) => {
      if (err) reject(new Error(err.killed ? 'timeout' : 'HTTP error (curl ' + (err.code || 'failed') + ')'));
      else resolve(stdout);
    });
  });
}

function fetchBuffer(url, timeoutMs = 9000, maxBytes = 12 * 1024 * 1024, depth = 0) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': UA, 'Accept': 'image/*,*/*' } }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && depth < 4) {
        res.resume();
        resolve(fetchBuffer(new URL(res.headers.location, url).toString(), timeoutMs, maxBytes, depth + 1));
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error('HTTP ' + res.statusCode));
        return;
      }
      const chunks = [];
      let total = 0;
      res.on('data', c => {
        total += c.length;
        if (total > maxBytes) {
          req.destroy(new Error('Image too large'));
          return;
        }
        chunks.push(c);
      });
      res.on('end', () => resolve({ buf: Buffer.concat(chunks), type: res.headers['content-type'] || 'image/jpeg' }));
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

function toDataUrl(img) {
  let mime = String(img.type || 'image/jpeg').split(';')[0].trim().toLowerCase();
  if (!mime.startsWith('image/')) mime = 'image/jpeg';
  return 'data:' + mime + ';base64,' + img.buf.toString('base64');
}

function unescapeHtml(s) {
  return String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

/* ---------- title search (IMDb suggestions) ---------- */

async function imdbRaw(q) {
  const url = 'https://v3.sg.media-imdb.com/suggestion/x/' + encodeURIComponent(q) + '.json?includeVideos=0';
  const data = await fetchJson(url);
  const out = [];
  for (const it of (data && data.d) || []) {
    if (!it.id || !String(it.id).startsWith('tt') || !it.l) continue;
    const kind = TYPE_LABELS[it.qid];
    if (!kind) continue;
    out.push({ t: it.l, y: it.y || '', kind, img: (it.i && it.i.imageUrl) || '' });
  }
  return out;
}

const searchCache = new Map();

async function searchTitles(q) {
  const key = q.toLowerCase();
  if (searchCache.has(key)) return searchCache.get(key);
  const results = (await imdbRaw(q)).slice(0, 8);
  searchCache.set(key, results);
  if (searchCache.size > 300) searchCache.delete(searchCache.keys().next().value);
  return results;
}

ipcMain.handle('search-titles', async (event, q) => {
  q = String(q || '').trim();
  if (q.length < 2) return { ok: true, results: [] };
  try {
    return { ok: true, results: await searchTitles(q) };
  } catch (err) {
    return { ok: false, error: err.message, results: [] };
  }
});

ipcMain.handle('fetch-image', async (event, url) => {
  try {
    const u = new URL(String(url));
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Only http(s) URLs');
    const img = await fetchBuffer(u.toString());
    return { ok: true, data: toDataUrl(img) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

/* ---------- image search: posters + stills ---------- */
/* Each source returns [{ url, label, kind: 'poster' | 'still' }]. */

async function imdbImages(q) {
  const raw = await imdbRaw(q);
  return raw.filter(r => r.img).slice(0, 6).map(r => ({
    url: r.img,
    label: r.t + (r.y ? ' (' + r.y + ')' : '') + ' · ' + r.kind,
    kind: 'poster',
  }));
}

const LB_HEADERS = { 'Accept': 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.9', 'Referer': 'https://letterboxd.com/' };

async function letterboxdImages(q) {
  const enc = encodeURIComponent(q);
  const html = await curlText('https://letterboxd.com/s/search/films/' + enc + '/', {
    ...LB_HEADERS,
    'Referer': 'https://letterboxd.com/search/films/' + enc + '/',
    'X-Requested-With': 'XMLHttpRequest',
  });
  const films = [];
  const re = /data-item-name="([^"]+)"\s+data-item-slug="([^"]+)"/g;
  let m;
  while ((m = re.exec(html)) && films.length < 2) {
    if (/^[a-z0-9-]+$/i.test(m[2])) films.push({ name: unescapeHtml(m[1]), slug: m[2] });
  }
  const pages = await Promise.all(films.map(async f => {
    try {
      const page = await curlText('https://letterboxd.com/film/' + f.slug + '/', LB_HEADERS);
      const out = [];
      const po = page.match(/https:\/\/a\.ltrbxd\.com\/resized\/film-poster\/[^"'\s]+?\.jpg\?v=[a-z0-9]+/i);
      const bd = page.match(/data-backdrop2x="(https:\/\/a\.ltrbxd\.com\/[^"]+)"/) || page.match(/data-backdrop="(https:\/\/a\.ltrbxd\.com\/[^"]+)"/);
      if (po) out.push({ url: unescapeHtml(po[0]), label: f.name + ' · Letterboxd', kind: 'poster' });
      if (bd) out.push({ url: unescapeHtml(bd[1]), label: f.name + ' · backdrop', kind: 'still' });
      return out;
    } catch (e) {
      return [];
    }
  }));
  return pages.flat();
}

async function tvmazeImages(q) {
  const data = await fetchJson('https://api.tvmaze.com/search/shows?q=' + encodeURIComponent(q));
  const shows = (data || []).map(x => x.show).filter(Boolean);
  const items = [];
  const add = (url, label, kind) => {
    if (!url || items.some(i => i.url === url)) return false;
    items.push({ url, label, kind });
    return true;
  };
  const yr = s => (s.premiered ? ' (' + s.premiered.slice(0, 4) + ')' : '');
  for (const s of shows.slice(0, 4)) {
    if (s.image && s.image.original) add(s.image.original, s.name + yr(s) + ' · TVMaze', 'poster');
  }
  const top = shows[0];
  if (top) {
    try {
      const imgs = await fetchJson('https://api.tvmaze.com/shows/' + top.id + '/images');
      let pc = 0, sc = 0;
      for (const im of imgs || []) {
        const u = im.resolutions && im.resolutions.original && im.resolutions.original.url;
        if (!u) continue;
        if (im.type === 'poster' && pc < 4) {
          if (add(u, top.name + yr(top) + ' · TVMaze poster', 'poster')) pc++;
        } else if (im.type === 'background' && sc < 6) {
          if (add(u, top.name + yr(top) + ' · TVMaze still', 'still')) sc++;
        }
      }
    } catch (e) {}
  }
  return items;
}

async function itunesImages(q) {
  const data = await fetchJson('https://itunes.apple.com/search?term=' + encodeURIComponent(q) + '&limit=25&country=US');
  const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
  const items = [];
  const seen = new Set();
  for (const m of (data && data.results) || []) {
    if (m.kind !== 'feature-movie' || !m.artworkUrl100) continue;
    const name = String(m.trackName || '').replace(/\s*\(\d{4}\)\s*$/, '');
    const lname = name.toLowerCase();
    if (!tokens.every(tk => lname.includes(tk))) continue;
    const url = m.artworkUrl100.replace(/\/\d+x\d+bb\./, '/600x600bb.');
    if (seen.has(url)) continue;
    seen.add(url);
    items.push({ url, label: name + ' (' + (m.releaseDate || '').slice(0, 4) + ') · iTunes', kind: 'poster' });
    if (items.length >= 6) break;
  }
  return items;
}

async function tmdbImages(q, key) {
  const base = 'https://api.themoviedb.org/3';
  const k = encodeURIComponent(key);
  const search = await fetchJson(base + '/search/multi?api_key=' + k + '&include_adult=false&query=' + encodeURIComponent(q));
  const results = ((search && search.results) || []).filter(r => r.media_type === 'movie' || r.media_type === 'tv');
  const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
  const nameOf = r => String(r.title || r.name || '').toLowerCase();
  const pick = results.find(r => tokens.every(t => nameOf(r).includes(t))) || results[0];
  if (!pick) return [];
  const type = pick.media_type === 'tv' ? 'tv' : 'movie';
  const title = pick.title || pick.name || q;
  const year = String(pick.release_date || pick.first_air_date || '').slice(0, 4);
  const orig = pick.original_language || '';
  const label = title + (year ? ' (' + year + ')' : '');
  const imgs = await fetchJson(base + '/' + type + '/' + pick.id + '/images?api_key=' + k);
  const items = [];
  const nullLang = iso => iso === null || iso === undefined || iso === 'xx';
  const posterRank = p => (nullLang(p.iso_639_1) ? 0 : p.iso_639_1 === orig ? 1 : p.iso_639_1 === 'en' ? 2 : 3);
  const backRank = b => (nullLang(b.iso_639_1) ? 0 : 1);
  const posters = (imgs.posters || []).filter(p => p.file_path).sort((a, b) => posterRank(a) - posterRank(b));
  const backs = (imgs.backdrops || []).filter(b => b.file_path).sort((a, b) => backRank(a) - backRank(b));
  posters.slice(0, 8).forEach(p => items.push({ url: 'https://image.tmdb.org/t/p/w500' + p.file_path, label: label + ' · TMDB poster', kind: 'poster' }));
  backs.slice(0, 10).forEach(b => items.push({ url: 'https://image.tmdb.org/t/p/w1280' + b.file_path, label: label + ' · TMDB still', kind: 'still' }));
  return items;
}

ipcMain.handle('search-images', async (event, q, tmdbKey) => {
  q = String(q || '').trim();
  if (q.length < 2) return { ok: false, items: [], errors: [], error: 'Type a title to search' };
  const key = String(tmdbKey || '').trim();
  const jobs = [
    ['IMDb', () => imdbImages(q)],
    ['Letterboxd', () => letterboxdImages(q)],
    ['TVMaze', () => tvmazeImages(q)],
    ['iTunes', () => itunesImages(q)],
  ];
  if (key) jobs.push(['TMDB', () => tmdbImages(q, key)]);
  const errors = [];
  const perSource = await Promise.all(jobs.map(async ([source, fn]) => {
    let list;
    try {
      list = await fn();
    } catch (err) {
      errors.push({ source, message: err.message });
      return [];
    }
    const linked = await Promise.all(list.slice(0, 20).map(async it => {
      try {
        const img = await fetchBuffer(it.url);
        return { source, kind: it.kind, label: it.label, data: toDataUrl(img) };
      } catch (e) {
        return null;
      }
    }));
    return linked.filter(Boolean);
  }));
  const items = perSource.flat();
  return { ok: items.length > 0, items, errors };
});

/* ---------- window ---------- */

function createWindow() {
  const win = new BrowserWindow({
    width: 1320,
    height: 880,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: '#0d1117',
    autoHideMenuBar: true,
    show: !smokePath,
    icon: path.join(__dirname, 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'index.html'));

  if (smokePath) {
    win.webContents.once('did-finish-load', async () => {
      await new Promise(r => setTimeout(r, 1200));
      try {
        const script = '(async () => {' +
          'const r1 = await window.filmApp.searchTitles("parasite");' +
          'const r2 = await window.filmApp.searchTitles("la casa de papel");' +
          'const r3 = await window.filmApp.searchTitles("\\uAE30\\uC0DD\\uCDA9");' +
          'const cnt = r => { const m = {}; for (const i of r.items) { const k = i.source + ":" + i.kind; m[k] = (m[k] || 0) + 1; } return m; };' +
          'const p1 = await window.filmApp.searchImages("carol", "");' +
          'const p2 = await window.filmApp.searchImages("money heist", "");' +
          'const p3 = await window.filmApp.searchImages("carol", "00000000000000000000000000000000");' +
          'let auto = null;' +
          'if (r1.results[0] && r1.results[0].img) { const f = await window.filmApp.fetchImage(r1.results[0].img); auto = f.ok ? f.data.slice(0, 30) : ("ERR " + f.error); }' +
          'return JSON.stringify({' +
          ' title: document.title, ok: r1.ok && r2.ok && r3.ok, auto,' +
          ' r1: r1.results.slice(0, 1), r3: r3.results.slice(0, 1),' +
          ' p1: cnt(p1), p1err: p1.errors.map(e => e.source + ":" + e.message),' +
          ' p2: cnt(p2), p3err: p3.errors.map(e => e.source + ":" + e.message),' +
          ' lbl: [...document.querySelectorAll("#posterModal h3")].map(x => x.textContent) });' +
          '})()';
        const info = await win.webContents.executeJavaScript(script);
        const img = await win.webContents.capturePage();
        fs.writeFileSync(smokePath + '.json', info);
        fs.writeFileSync(smokePath + '.png', img.toPNG());
      } catch (err) {
        fs.writeFileSync(smokePath + '.json', JSON.stringify({ error: String(err) }));
      }
      app.quit();
    });
  }
}

ipcMain.handle('save-files', async (event, files) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const res = await dialog.showOpenDialog(win, {
    title: 'Choose a folder to save the images',
    defaultPath: app.getPath('downloads'),
    properties: ['openDirectory', 'createDirectory'],
    buttonLabel: 'Save here',
  });
  if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true };
  try {
    const dir = res.filePaths[0];
    for (const f of files) {
      const base64 = String(f.data).replace(/^data:[^;]+;base64,/, '');
      fs.writeFileSync(path.join(dir, path.basename(f.name)), Buffer.from(base64, 'base64'));
    }
    return { ok: true, dir, count: files.length };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
