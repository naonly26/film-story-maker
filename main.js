const { app, BrowserWindow, ipcMain, dialog, clipboard, ClipboardItem } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const https = require('https');
const { execFile, spawn } = require('child_process');

const smokePath = process.env.FSM_SMOKE || '';
const headless = !!process.env.FSM_HEADLESS;

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const TYPE_LABELS = {
  movie: 'Film',
  tvSeries: 'Series',
  tvMiniSeries: 'Mini-series',
  tvMovie: 'TV film',
};

function fetchText(url, headers = {}, timeoutMs = 8000, depth = 0) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': UA, ...headers } }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && depth < 4) {
        res.resume();
        resolve(fetchText(new URL(res.headers.location, url).toString(), headers, timeoutMs, depth + 1));
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error('HTTP ' + res.statusCode));
        return;
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', c => {
        body += c;
        if (body.length > 4e6) req.destroy(new Error('Response too large'));
      });
      res.on('end', () => resolve(body));
      res.on('error', reject);
      res.on('aborted', () => reject(new Error('aborted')));
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

async function fetchJson(url, timeoutMs = 6000) {
  return JSON.parse(await fetchText(url, { 'Accept': 'application/json' }, timeoutMs));
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

// FilmGrab and Movie Screencaps throttle bursts, so their requests run one at a time with a gap.
const gates = new Map();
function serialize(key, gapMs, fn) {
  const prev = gates.get(key) || Promise.resolve();
  const run = prev.then(async () => {
    await sleep(gapMs);
    return fn();
  });
  gates.set(key, run.catch(() => {}));
  return run;
}

function normTitle(s) {
  return String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\((?:[^)]*)\)|\[[^\]]*\]/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
}

function matchTokens(q) {
  return normTitle(q).split(' ').filter(t => t && !/^\d{4}$/.test(t));
}

function matchTitle(list, q, nameOf) {
  const qn = normTitle(q);
  const toks = matchTokens(q);
  const exact = list.find(x => normTitle(nameOf(x)) === qn);
  if (exact) return exact;
  if (!toks.length) return list[0] || null;
  return list.find(x => {
    const nt = normTitle(nameOf(x)).split(' ');
    return toks.every(t => nt.includes(t));
  }) || null;
}

function splitNameYear(s) {
  const raw = unescapeHtml(String(s || '')).trim();
  const m = raw.match(/^(.*?)\s*\((\d{4})\)\s*$/);
  return m ? { name: m[1].trim(), year: m[2] } : { name: raw, year: '' };
}

function kindFamily(kind) {
  if (kind === 'Series' || kind === 'Mini-series') return 'tv';
  if (kind === 'Film' || kind === 'TV film') return 'movie';
  return '';
}

// The picker's chosen film/series is sent along as { t, y, kind, id }; keep every source inside that identity.
function metaFrom(p) {
  p = typeof p === 'string' ? { t: p } : (p || {});
  const t = String(p.t || '').trim();
  const y = /^\d{4}$/.test(String(p.y || '').trim()) ? String(p.y).trim() : '';
  const kind = ['Film', 'Series', 'Mini-series', 'TV film'].includes(p.kind) ? p.kind : '';
  const id = /^tt\d+$/.test(String(p.id || '')) ? String(p.id) : '';
  return { t, y, kind, id, strict: !!(y || kind || id) };
}

function fitsMeta(name, yearHint, kindFam, meta) {
  if (!meta.strict) return true;
  const sp = splitNameYear(name);
  if (normTitle(sp.name) !== normTitle(meta.t)) return false;
  const yr = sp.year || String(yearHint || '');
  if (meta.y && yr !== meta.y) return false;
  const mf = kindFamily(meta.kind);
  if (mf && kindFam && mf !== kindFam) return false;
  return true;
}

function spread(arr, n) {
  if (arr.length <= n) return arr.slice();
  const out = [];
  for (let i = 0; i < n; i++) out.push(arr[Math.round(i * (arr.length - 1) / (n - 1))]);
  return [...new Set(out)];
}

async function mapLimit(list, limit, fn) {
  const out = new Array(list.length);
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const i = next++;
      out[i] = await fn(list[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, worker));
  return out;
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
      res.on('error', reject);
      res.on('aborted', () => reject(new Error('aborted')));
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

function sniffImageType(b) {
  if (b && b.length > 12) {
    if (b[0] === 0x89 && b[1] === 0x50) return 'image/png';
    if (b[0] === 0x47 && b[1] === 0x49) return 'image/gif';
    if (b[0] === 0x52 && b[1] === 0x49) return 'image/webp';
  }
  return 'image/jpeg';
}

// Node's TLS handshake stalls on assets.fanart.tv (dropped after ~45s, socket timeout never fires); system curl fetches it fine.
function curlBuffer(url, timeoutMs = 12000, maxBytes = 12 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const args = ['-fsSL', '--connect-timeout', '6', '--max-time', String(Math.max(1, Math.ceil(timeoutMs / 1000))), '-A', UA, '-H', 'Accept: image/*,*/*', '--', url];
    const child = spawn('curl.exe', args, { windowsHide: true });
    const chunks = [];
    let total = 0, done = false;
    const fail = msg => {
      if (done) return;
      done = true;
      child.kill();
      reject(new Error(msg));
    };
    child.stdout.on('data', c => {
      total += c.length;
      if (total > maxBytes) { fail('Image too large'); return; }
      chunks.push(c);
    });
    child.stderr.on('data', () => {});
    child.on('error', e => fail(e.message));
    child.on('close', code => {
      if (done) return;
      if (code !== 0) {
        fail(code === 28 ? 'timeout' : code === 22 ? 'HTTP error' : code === 63 ? 'Image too large' : 'curl exit ' + code);
        return;
      }
      done = true;
      resolve({ buf: Buffer.concat(chunks), type: sniffImageType(chunks[0]) });
    });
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
    out.push({ id: it.id, t: it.l, y: it.y || '', kind, img: (it.i && it.i.imageUrl) || '' });
  }
  return out;
}

const searchCache = new Map();

const NUM_WORDS = { zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10' };

async function searchTitles(q) {
  const key = q.toLowerCase();
  if (searchCache.has(key)) return searchCache.get(key);
  let results = await imdbRaw(q);
  if (!results.length) {
    // IMDb suggestions are literal, so "big hero six" finds nothing; retry with digits ("big hero 6").
    const digits = q.replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine|ten)\b/gi, w => NUM_WORDS[w.toLowerCase()]);
    if (digits !== q) results = await imdbRaw(digits);
  }
  if (!results.length) {
    const words = q.split(/\s+/);
    if (words.length > 2) results = await imdbRaw(words.slice(0, 2).join(' '));
  }
  results = results.slice(0, 8);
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
    const img = await curlBuffer(u.toString(), 15000).catch(() => fetchBuffer(u.toString()));
    return { ok: true, data: toDataUrl(img) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

/* ---------- image search: posters + stills ---------- */
/* Each source returns [{ url, label, kind: 'poster' | 'still' }]. */

async function imdbImages(q, meta) {
  const raw = await imdbRaw(meta.t || q);
  let list = raw;
  if (meta.strict) {
    list = (meta.id && raw.filter(r => r.id === meta.id)) || [];
    if (!list.length) list = raw.filter(r => fitsMeta(r.t, r.y, kindFamily(r.kind), meta));
  }
  return list.filter(r => r.img).slice(0, 6).map(r => ({
    url: r.img,
    label: r.t + (r.y ? ' (' + r.y + ')' : '') + ' · ' + r.kind,
    kind: 'poster',
  }));
}

const LB_HEADERS = { 'Accept': 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.9', 'Referer': 'https://letterboxd.com/' };

async function letterboxdImages(q, meta) {
  const enc = encodeURIComponent(meta.t || q);
  const html = await curlText('https://letterboxd.com/s/search/films/' + enc + '/', {
    ...LB_HEADERS,
    'Referer': 'https://letterboxd.com/search/films/' + enc + '/',
    'X-Requested-With': 'XMLHttpRequest',
  });
  const films = [];
  const re = /data-item-name="([^"]+)"\s+data-item-slug="([^"]+)"/g;
  let m;
  while ((m = re.exec(html)) && films.length < 2) {
    if (!/^[a-z0-9-]+$/i.test(m[2])) continue;
    const name = unescapeHtml(m[1]);
    if (meta.strict && !fitsMeta(name, '', 'movie', meta)) continue;
    films.push({ name, slug: m[2] });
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

// The member's public activity feed (diary / reviews / ratings); watchlist & diary pages sit behind a Cloudflare challenge.
ipcMain.handle('lb-feed', async (event, user) => {
  try {
    const u = String(user || '').trim().replace(/^@+/, '');
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(u)) throw new Error('Bad username');
    const xml = await curlText('https://letterboxd.com/' + u + '/rss/', {
      ...LB_HEADERS,
      'Accept': 'application/rss+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.5',
      'Referer': 'https://letterboxd.com/' + u + '/',
    });
    return { ok: true, xml };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('lb-poster', async (event, slug) => {
  try {
    const s = String(slug || '').replace(/^\/+|\/+$/g, '');
    if (!/^[A-Za-z0-9_-]{1,120}$/.test(s)) throw new Error('Bad film');
    const page = await curlText('https://letterboxd.com/film/' + s + '/', LB_HEADERS);
    const po = page.match(/https:\/\/a\.ltrbxd\.com\/resized\/film-poster\/[^"'\s]+?\.jpg\?v=[a-z0-9]+/i);
    if (!po) throw new Error('No poster found');
    return { ok: true, url: unescapeHtml(po[0]) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

async function tvmazeImages(q, meta) {
  if (meta.strict && kindFamily(meta.kind) === 'movie') return [];
  const data = await fetchJson('https://api.tvmaze.com/search/shows?q=' + encodeURIComponent(meta.t || q));
  let shows = (data || []).map(x => x.show).filter(Boolean);
  if (meta.strict) shows = shows.filter(s => fitsMeta(s.name, s.premiered ? s.premiered.slice(0, 4) : '', 'tv', meta));
  if (!shows.length) return [];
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

async function itunesImages(q, meta) {
  if (meta.strict && kindFamily(meta.kind) === 'tv') return [];
  const data = await fetchJson('https://itunes.apple.com/search?term=' + encodeURIComponent(meta.t || q) + '&limit=25&country=US');
  const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
  const items = [];
  const seen = new Set();
  for (const m of (data && data.results) || []) {
    if (m.kind !== 'feature-movie' || !m.artworkUrl100) continue;
    const track = String(m.trackName || '');
    const name = track.replace(/\s*\(\d{4}\)\s*$/, '');
    const yr = (track.match(/\((\d{4})\)\s*$/) || [])[1] || String(m.releaseDate || '').slice(0, 4);
    if (meta.strict) {
      if (!fitsMeta(name, yr, 'movie', meta)) continue;
    } else {
      const lname = name.toLowerCase();
      if (!tokens.every(tk => lname.includes(tk))) continue;
    }
    const url = m.artworkUrl100.replace(/\/\d+x\d+bb\./, '/600x600bb.');
    if (seen.has(url)) continue;
    seen.add(url);
    items.push({ url, label: name + ' (' + yr + ') · iTunes', kind: 'poster' });
    if (items.length >= 6) break;
  }
  return items;
}

async function tmdbImages(q, key, meta) {
  const base = 'https://api.themoviedb.org/3';
  const k = encodeURIComponent(key);
  const fam = kindFamily(meta.kind);
  let pick = null;
  const take = (r, type) => (r ? { ...r, media_type: type } : null);
  if (meta.id) {
    const found = await fetchJson(base + '/find/' + meta.id + '?api_key=' + k + '&external_source=imdb_id');
    const movies = ((found && found.movie_results) || []).map(r => take(r, 'movie'));
    const tvs = ((found && found.tv_results) || []).map(r => take(r, 'tv'));
    pick = (fam === 'tv' ? tvs : fam === 'movie' ? movies : movies.concat(tvs))[0] || null;
  }
  if (!pick && meta.strict) {
    const search = await fetchJson(base + '/search/multi?api_key=' + k + '&include_adult=false&query=' + encodeURIComponent(meta.t || q));
    const results = ((search && search.results) || []).filter(r => r.media_type === 'movie' || r.media_type === 'tv');
    pick = results.find(r => {
      if (fam && r.media_type !== fam) return false;
      const names = [r.title, r.name, r.original_title, r.original_name].filter(Boolean);
      if (!names.some(n => normTitle(n) === normTitle(meta.t))) return false;
      const y = String(r.release_date || r.first_air_date || '').slice(0, 4);
      return !meta.y || y === meta.y;
    }) || null;
  }
  if (!pick && !meta.strict) {
    const search = await fetchJson(base + '/search/multi?api_key=' + k + '&include_adult=false&query=' + encodeURIComponent(q));
    const results = ((search && search.results) || []).filter(r => r.media_type === 'movie' || r.media_type === 'tv');
    const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
    const nameOf = r => String(r.title || r.name || '').toLowerCase();
    pick = results.find(r => tokens.every(t => nameOf(r).includes(t))) || results[0];
  }
  if (!pick) return [];
  const type = pick.media_type === 'tv' ? 'tv' : 'movie';
  const title = pick.title || pick.name || meta.t || q;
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
  const logoRank = l => (nullLang(l.iso_639_1) ? 0 : l.iso_639_1 === 'en' ? 1 : l.iso_639_1 === orig ? 2 : 3);
  const logos = (imgs.logos || []).filter(l => l.file_path && /\.png$/i.test(l.file_path)).sort((a, b) => logoRank(a) - logoRank(b));
  logos.slice(0, 6).forEach(l => items.push({ url: 'https://image.tmdb.org/t/p/w500' + l.file_path, label: label + ' · TMDB title logo', kind: 'logo' }));
  return items;
}

async function shotCafeImages(q, meta) {
  if (meta.strict && kindFamily(meta.kind) === 'tv') return [];
  const search = async term => {
    const txt = await fetchText('https://shot.cafe/server.php?z=movies&q=' + encodeURIComponent(term), { 'Referer': 'https://shot.cafe/', 'Accept': 'application/json' });
    const data = JSON.parse(txt);
    return Array.isArray(data) ? data : [];
  };
  let list = await search(meta.t || q);
  if (!list.length) {
    const words = q.split(/\s+/).filter(w => w.length >= 4);
    if (words.length > 1) list = await search(words[0]);
  }
  const valid = list.filter(x => x && x.pslug && /^[a-z0-9-]+$/i.test(x.pslug));
  const hit = meta.strict
    ? valid.find(x => fitsMeta(x.title, x.year, 'movie', meta))
    : matchTitle(valid, q, x => x.title);
  if (!hit) return [];
  const html = await fetchText('https://shot.cafe/results.php?j=1&tz=movie&movie=' + hit.pslug + '&page=1', {
    'Referer': 'https://shot.cafe/movie/' + hit.pslug, 'Accept': 'text/html,application/xhtml+xml',
  });
  const urls = [];
  const re = /data-img-img="(\/images\/o\/[^"]+)"/g;
  let m;
  while ((m = re.exec(html)) && urls.length < 40) urls.push('https://shot.cafe' + m[1]);
  const label = hit.title + (hit.year ? ' (' + hit.year + ')' : '');
  return spread(urls, 10).map(url => ({ url, label: label + ' · Shot.Cafe', kind: 'still' }));
}

const fgCache = new Map();

async function filmGrabImages(q, meta) {
  const term = meta.t || q;
  const ck = (term + '|' + meta.y + '|' + (meta.strict ? 's' : 'l')).toLowerCase();
  if (fgCache.has(ck)) return fgCache.get(ck);
  const items = await serialize('filmgrab', 1200, async () => {
    const posts = await fetchJson('https://film-grab.com/wp-json/wp/v2/posts?search=' + encodeURIComponent(term) + '&per_page=8&_fields=id,title');
    const list = (Array.isArray(posts) ? posts : []).filter(p => p && p.id);
    const hit = meta.strict
      ? list.find(p => fitsMeta((p.title && p.title.rendered) || '', '', 'movie', meta))
      : matchTitle(list, q, p => p.title && p.title.rendered);
    if (!hit) return [];
    await sleep(1100);
    const post = await fetchJson('https://film-grab.com/wp-json/wp/v2/posts/' + hit.id + '?_fields=content');
    const html = (post && post.content && post.content.rendered) || '';
    const urls = [];
    const re = /https?:\/\/film-grab\.com\/wp-content\/uploads\/photo-gallery\/(?!thumb\/)[^"'\s)<>]+\.(?:jpe?g|png|webp)/gi;
    let m;
    while ((m = re.exec(html))) {
      if (!urls.includes(m[0])) urls.push(m[0]);
    }
    const label = unescapeHtml(hit.title.rendered || q);
    return spread(urls, 12).map(url => ({ url, label: label + ' · FilmGrab', kind: 'still' }));
  });
  if (items.length) {
    fgCache.set(ck, items);
    if (fgCache.size > 80) fgCache.delete(fgCache.keys().next().value);
  }
  return items;
}

async function movieScreencapsImages(q, meta) {
  const term = meta.t || q;
  const urlYear = u => (String(u || '').match(/-(\d{4})\/?$/) || [])[1] || '';
  return serialize('mscreencaps', 1500, async () => {
    const data = await fetchJson('https://movie-screencaps.com/wp-json/wp/v2/search?search=' + encodeURIComponent(term) + '&per_page=10&_fields=title,url');
    const list = (Array.isArray(data) ? data : []).filter(x => x && /^https:\/\/movie-screencaps\.com\/[a-z0-9-]+\/$/.test(x.url || ''));
    const hit = meta.strict
      ? list.find(x => fitsMeta(x.title || '', urlYear(x.url), '', meta))
      : matchTitle(list, q, x => x.title);
    if (!hit) return [];
    await sleep(1300);
    const html = await fetchText(hit.url, { 'Accept': 'text/html,application/xhtml+xml' });
    if (/<title>\s*Bot Verification/i.test(html.slice(0, 1500))) throw new Error('rate limited (bot check) — try again in a minute');
    const urls = [];
    const re = /href="(https:\/\/i0\.wp\.com\/imgs\.screencaps\.us\/[^"?]+\.(?:jpe?g|png))(?:\?[^"]*)?"/gi;
    let m;
    while ((m = re.exec(html))) {
      if (!urls.includes(m[1])) urls.push(m[1]);
    }
    const label = unescapeHtml(hit.title || q);
    return spread(urls, 8).map(url => ({ url: url + '?ssl=1', label: label + ' · Movie Screencaps', kind: 'still' }));
  });
}

async function fanartImages(q, key, meta) {
  const fam = kindFamily(meta.kind);
  let id = meta.id, isTv = fam === 'tv';
  let label = meta.t + (meta.y ? ' (' + meta.y + ')' : '');
  if (!id || !fam) {
    const titles = await searchTitles(meta.t || q).catch(() => []);
    const hit = meta.strict
      ? (id ? titles.find(t => t.id === id) : null) || titles.find(t => fitsMeta(t.t, t.y, kindFamily(t.kind), meta))
      : matchTitle(titles, q, t => t.t);
    if (!hit || !/^tt\d+$/.test(hit.id || '')) return [];
    id = id || hit.id;
    if (!fam) isTv = kindFamily(hit.kind) === 'tv';
    label = hit.t + (hit.y ? ' (' + hit.y + ')' : '');
  }
  const data = await fetchJson('https://webservice.fanart.tv/v3/' + (isTv ? 'tv' : 'movies') + '/' + id + '?api_key=' + encodeURIComponent(key));
  const items = [];
  const add = (arr, kind, tag, max) => {
    const sorted = (Array.isArray(arr) ? arr : []).filter(x => x && x.url)
      .sort((a, b) => Number(b.likes || 0) - Number(a.likes || 0));
    let n = 0;
    for (const x of sorted) {
      if (n >= max) break;
      if (items.some(i => i.url === x.url)) continue;
      items.push({ url: x.url, label: label + ' · Fanart.tv ' + tag, kind });
      n++;
    }
  };
  add(isTv ? data.showbackground : data.moviebackground, 'still', 'backdrop', 4);
  add(isTv ? data.tvthumb : data.moviethumb, 'still', 'thumb', 2);
  add(isTv ? data.tvposter : data.movieposter, 'poster', 'poster', 4);
  add(isTv ? data.hdtvlogo : data.hdmovielogo, 'logo', 'logo', 3);
  add(isTv ? data.clearlogo : data.movelogo, 'logo', 'logo', 3);
  return items;
}

ipcMain.handle('search-images', async (event, query, tmdbKey, fanartKey, reqId) => {
  const meta = metaFrom(query);
  const q = meta.t;
  if (q.length < 2) return { ok: false, items: [], errors: [], error: 'Type a title to search' };
  const key = String(tmdbKey || '').trim();
  const fKey = String(fanartKey || '').trim();
  const jobs = [
    ['IMDb', () => imdbImages(q, meta)],
    ['Letterboxd', () => letterboxdImages(q, meta)],
    ['TVMaze', () => tvmazeImages(q, meta)],
    ['iTunes', () => itunesImages(q, meta)],
    ['Shot.Cafe', () => shotCafeImages(q, meta)],
    ['FilmGrab', () => filmGrabImages(q, meta)],
    ['Movie Screencaps', () => movieScreencapsImages(q, meta)],
  ];
  if (key) jobs.push(['TMDB', () => tmdbImages(q, key, meta)]);
  if (fKey) jobs.push(['Fanart.tv', () => fanartImages(q, fKey, meta)]);
  const errors = [];
  const queue = [];
  const got = [];
  const wc = event.sender;
  let seq = 0, pending = jobs.length, active = 0, finished = false, resolveAll, emitTimer = null;
  const allDone = new Promise(r => { resolveAll = r; });
  const sendItems = () => got.filter(t => t.data).sort((a, b) => a.seq - b.seq)
    .map(t => ({ source: t.source, kind: t.kind, label: t.label, data: t.data }));
  const emitLater = () => {
    if (emitTimer || finished || wc.isDestroyed()) return;
    emitTimer = setTimeout(() => {
      emitTimer = null;
      if (finished || wc.isDestroyed()) return;
      try { wc.send('images-progress', { reqId, items: sendItems(), errors: errors.slice() }); } catch (e) {}
    }, 400);
  };
  // Images start downloading as soon as their source's list arrives, so slow lookups overlap with downloads.
  const pump = () => {
    if (finished) return;
    while (active < 10 && queue.length) {
      const task = queue.shift();
      active++;
      curlBuffer(task.url, 12000).then(img => {
        task.data = toDataUrl(img);
      }).catch(() => {
        task.data = null;
      }).then(() => {
        got.push(task);
        active--;
        pump();
        emitLater();
      });
    }
    if (pending === 0 && active === 0 && queue.length === 0) {
      finished = true;
      if (emitTimer) { clearTimeout(emitTimer); emitTimer = null; }
      resolveAll();
    }
  };
  for (const [source, fn] of jobs) {
    Promise.resolve().then(fn).then(list => {
      for (const it of (list || []).slice(0, 30)) queue.push({ seq: seq++, source, kind: it.kind, label: it.label, url: it.url });
      pending--;
      pump();
    }).catch(err => {
      errors.push({ source, message: err.message });
      pending--;
      pump();
    });
  }
  // Overall cap so the picker never spins forever on a slow host; whatever has arrived is returned.
  await Promise.race([allDone, sleep(45000)]);
  finished = true;
  if (emitTimer) { clearTimeout(emitTimer); emitTimer = null; }
  const items = sendItems();
  return { ok: items.length > 0, items, errors };
});

/* ---------- clips: IMDb trailers & scenes ---------- */

const IMDB_GQL = 'https://api.graphql.imdb.com/';
const GQL_HEADERS = {
  'Content-Type': 'application/json',
  'Accept': 'application/graphql+json, application/json',
  'x-imdb-client-name': 'imdb-web-next',
  'x-imdb-user-country': 'US',
  'x-imdb-user-language': 'en-US',
  'Origin': 'https://www.imdb.com',
  'Referer': 'https://www.imdb.com/',
};

function postJson(url, body, headers = {}, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const payload = Buffer.from(JSON.stringify(body));
    const req = https.request(url, {
      method: 'POST',
      headers: { 'User-Agent': UA, 'Content-Length': payload.length, ...headers },
    }, res => {
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        reject(new Error('HTTP ' + res.statusCode));
        return;
      }
      let text = '';
      res.setEncoding('utf8');
      res.on('data', c => {
        text += c;
        if (text.length > 4e6) req.destroy(new Error('Response too large'));
      });
      res.on('end', () => {
        try { resolve(JSON.parse(text)); } catch (e) { reject(new Error('Bad JSON')); }
      });
      res.on('error', reject);
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end(payload);
  });
}

async function imdbGql(query) {
  const data = await postJson(IMDB_GQL, { query }, GQL_HEADERS);
  if (data && data.errors && data.errors.length && !data.data) throw new Error(data.errors[0].message || 'IMDb query failed');
  return (data && data.data) || {};
}

async function imdbClipList(title, imdbId, meta) {
  meta = meta || metaFrom(title);
  let id = /^tt\d+$/.test(String(imdbId || meta.id || '')) ? String(imdbId || meta.id) : '';
  if (!id) {
    const titles = await searchTitles(meta.t || title).catch(() => []);
    const hit = meta.strict
      ? titles.find(t => fitsMeta(t.t, t.y, kindFamily(t.kind), meta))
      : matchTitle(titles, title, t => t.t);
    id = hit && /^tt\d+$/.test(hit.id || '') ? hit.id : '';
  }
  if (!id) return [];
  const data = await imdbGql('query { title(id: "' + id + '") { videoStrip { edges { node { id name { value } runtime { value } thumbnail { url } } } } } }');
  const edges = (data.title && data.title.videoStrip && data.title.videoStrip.edges) || [];
  const items = [];
  for (const e of edges) {
    const n = e && e.node;
    if (!n || !/^vi\d+$/.test(n.id || '')) continue;
    items.push({
      id: n.id,
      name: (n.name && n.name.value) || 'Clip',
      dur: Number(n.runtime && n.runtime.value) || 0,
      thumb: (n.thumbnail && n.thumbnail.url) || '',
    });
    if (items.length >= 24) break;
  }
  return items;
}

async function imdbClipMp4(id) {
  const data = await imdbGql('query { video(id: "' + id + '") { id playbackURLs { url videoDefinition mimeType } } }');
  const list = (data.video && data.video.playbackURLs) || [];
  const rank = d => (d === 'DEF_480p' ? 0 : d === 'DEF_720p' ? 1 : d === 'DEF_SD' ? 2 : d === 'DEF_1080p' ? 3 : 4);
  const mp4 = list
    .filter(p => p && p.mimeType === 'video/mp4' && /^https:\/\/imdb-video\.media-imdb\.com\//.test(p.url || ''))
    .sort((a, b) => rank(a.videoDefinition) - rank(b.videoDefinition));
  return mp4.length ? mp4[0].url : '';
}

const clipDir = () => path.join(app.getPath('userData'), 'clips');

function downloadFile(url, dest, timeoutMs = 150000, maxBytes = 90 * 1024 * 1024, depth = 0) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': UA, 'Accept': 'video/*,*/*' } }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && depth < 5) {
        res.resume();
        resolve(downloadFile(new URL(res.headers.location, url).toString(), dest, timeoutMs, maxBytes, depth + 1));
        return;
      }
      if (res.statusCode !== 200 && res.statusCode !== 206) {
        res.resume();
        reject(new Error('HTTP ' + res.statusCode));
        return;
      }
      const total = Number(res.headers['content-length']) || 0;
      if (total > maxBytes) {
        res.resume();
        reject(new Error('Clip too large'));
        return;
      }
      const part = dest + '.part';
      const out = fs.createWriteStream(part);
      let got = 0, failed = false;
      const fail = err => {
        if (failed) return;
        failed = true;
        out.destroy();
        fs.rm(part, { force: true }, () => reject(err));
      };
      res.on('data', c => {
        got += c.length;
        if (got > maxBytes) { req.destroy(new Error('Clip too large')); fail(new Error('Clip too large')); }
      });
      res.on('error', fail);
      res.on('aborted', () => fail(new Error('aborted')));
      out.on('error', fail);
      out.on('finish', () => {
        if (failed) return;
        if (!got) { fail(new Error('Empty clip')); return; }
        fs.rename(part, dest, err => (err ? reject(err) : resolve({ size: got })));
      });
      res.pipe(out);
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

function pruneClips(keepId) {
  try {
    const dir = clipDir();
    const list = fs.readdirSync(dir).filter(f => /^vi\d+\.mp4$/.test(f)).map(f => {
      const st = fs.statSync(path.join(dir, f));
      return { f, t: st.mtimeMs, s: st.size };
    }).sort((a, b) => b.t - a.t);
    let total = 0;
    list.forEach((x, i) => {
      total += x.s;
      if ((i >= 8 || total > 400 * 1024 * 1024) && x.f !== keepId + '.mp4') {
        try { fs.unlinkSync(path.join(dir, x.f)); } catch (e) {}
      }
    });
  } catch (e) {}
}

// The renderer runs from file://, where a local video would taint the canvas; this loopback server
// serves cached clips with Range + CORS headers so drawImage/toDataURL keep working.
let mediaServer = null, mediaPort = 0;
const MEDIA_HEAD = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Accept-Ranges': 'bytes',
  'Cache-Control': 'no-store',
};

function ensureMediaServer() {
  if (mediaServer) return Promise.resolve(mediaPort);
  return new Promise((resolve, reject) => {
    mediaServer = http.createServer((req, res) => {
      if (req.method === 'OPTIONS') { res.writeHead(204, MEDIA_HEAD); res.end(); return; }
      const m = /^\/clip\/(vi\d+)\.mp4$/.exec((req.url || '').split('?')[0]);
      const file = m && path.join(clipDir(), m[1] + '.mp4');
      let stat = null;
      try { stat = file ? fs.statSync(file) : null; } catch (e) {}
      if (!stat || !stat.isFile()) { res.writeHead(404, MEDIA_HEAD); res.end(); return; }
      const rm = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
      if (rm) {
        let start = rm[1] ? parseInt(rm[1], 10) : 0;
        let end = rm[2] ? parseInt(rm[2], 10) : stat.size - 1;
        if (isNaN(start) || isNaN(end) || start > end || start >= stat.size) {
          res.writeHead(416, { ...MEDIA_HEAD, 'Content-Range': 'bytes */' + stat.size });
          res.end();
          return;
        }
        end = Math.min(end, stat.size - 1);
        res.writeHead(206, { ...MEDIA_HEAD, 'Content-Type': 'video/mp4', 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${stat.size}` });
        if (req.method === 'HEAD') { res.end(); return; }
        fs.createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
        return;
      }
      res.writeHead(200, { ...MEDIA_HEAD, 'Content-Type': 'video/mp4', 'Content-Length': stat.size });
      if (req.method === 'HEAD') { res.end(); return; }
      fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
    });
    mediaServer.once('error', reject);
    mediaServer.listen(0, '127.0.0.1', () => {
      mediaPort = mediaServer.address().port;
      resolve(mediaPort);
    });
  });
}

ipcMain.handle('search-clips', async (event, payload) => {
  try {
    const p = typeof payload === 'string' ? { q: payload } : (payload || {});
    const q = String(p.q || '').trim();
    if (q.length < 2) return { ok: false, items: [], error: 'Type a title to search' };
    return { ok: true, items: await imdbClipList(q, p.id, metaFrom({ t: q, y: p.y, kind: p.kind, id: p.id })) };
  } catch (err) {
    return { ok: false, items: [], error: err.message };
  }
});

ipcMain.handle('fetch-clip', async (event, payload) => {
  try {
    const id = String((payload && payload.id) || '');
    if (!/^vi\d+$/.test(id)) throw new Error('Bad clip id');
    const dir = clipDir();
    fs.mkdirSync(dir, { recursive: true });
    const dest = path.join(dir, id + '.mp4');
    let cached = false;
    try { cached = fs.statSync(dest).size > 50000; } catch (e) {}
    if (!cached) {
      const mp4 = await imdbClipMp4(id);
      if (!mp4) throw new Error('No playable MP4 for this clip');
      await downloadFile(mp4, dest);
      pruneClips(id);
    }
    const port = await ensureMediaServer();
    return { ok: true, url: `http://127.0.0.1:${port}/clip/${id}.mp4`, cached };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

/* ---------- window ---------- */

function createWindow() {
  const win = new BrowserWindow({
    width: 1320,
    height: 880,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: '#0B0C0E',
    autoHideMenuBar: true,
    show: !smokePath && !headless,
    icon: path.join(__dirname, 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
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
          'const fk = ' + JSON.stringify(process.env.FSM_FANART_KEY || '') + ';' +
          'const p1 = await window.filmApp.searchImages("parasite", "", fk);' +
          'const p2 = await window.filmApp.searchImages("money heist", "", fk);' +
          'const p3 = await window.filmApp.searchImages("carol", "00000000000000000000000000000000", "");' +
          'const p4 = await window.filmApp.searchImages("the batman", "", "");' +
          'let auto = null;' +
          'if (r1.results[0] && r1.results[0].img) { const f = await window.filmApp.fetchImage(r1.results[0].img); auto = f.ok ? f.data.slice(0, 30) : ("ERR " + f.error); }' +
          'return JSON.stringify({' +
          ' title: document.title, ok: r1.ok && r2.ok && r3.ok, auto,' +
          ' r1: r1.results.slice(0, 1), r3: r3.results.slice(0, 1),' +
          ' p1: cnt(p1), p1err: p1.errors.map(e => e.source + ":" + e.message),' +
          ' p2: cnt(p2), p2err: p2.errors.map(e => e.source + ":" + e.message), p3err: p3.errors.map(e => e.source + ":" + e.message),' +
          ' p4: cnt(p4), p4err: p4.errors.map(e => e.source + ":" + e.message),' +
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

ipcMain.handle('save-video', async (event, file) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const name = path.basename(String((file && file.name) || 'film-story-maker-20s.webm'));
  const res = await dialog.showSaveDialog(win, {
    title: 'Save the 20 s video',
    defaultPath: path.join(app.getPath('downloads'), name),
    buttonLabel: 'Save video',
  });
  if (res.canceled || !res.filePath) return { ok: false, canceled: true };
  try {
    const base64 = String((file && file.data) || '').replace(/^data:[^;]+;base64,/, '');
    if (!base64) return { ok: false, error: 'Nothing to save' };
    fs.writeFileSync(res.filePath, Buffer.from(base64, 'base64'));
    return { ok: true, path: res.filePath, message: 'Video saved: ' + res.filePath };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('copy-image', async (event, dataUrl) => {
  try {
    const m = /^data:([^;]+);base64,(.+)$/.exec(String(dataUrl || ''));
    if (!m) return { ok: false, error: 'Nothing to copy' };
    const buf = Buffer.from(m[2], 'base64');
    if (!buf.length) return { ok: false, error: 'Nothing to copy' };
    await clipboard.write([new ClipboardItem({ [m[1]]: new Blob([buf], { type: m[1] }) })]);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('copy-text', async (event, text) => {
  try {
    await clipboard.write([new ClipboardItem({ 'text/plain': String(text == null ? '' : text) })]);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
