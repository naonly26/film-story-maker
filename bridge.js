/* Android app bridge: gives index.html the same window.filmApp API that preload.js provides on desktop. */
(function () {
  const Cap = window.Capacitor;
  if (window.filmApp || !Cap || typeof Cap.isNativePlatform !== 'function' || !Cap.isNativePlatform()) return;
  const Plugins = Cap.Plugins || {};
  const Http = Plugins.CapacitorHttp;
  if (!Http) return;

  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

  const TYPE_LABELS = {
    movie: 'Film',
    tvSeries: 'Series',
    tvMiniSeries: 'Mini-series',
    tvMovie: 'TV film',
  };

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

  function unescapeHtml(s) {
    return String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  }

  /* ---------- native HTTP (no CORS, same hosts as the desktop app) ---------- */

  async function http(opts) {
    return await Http.request({ method: 'GET', connectTimeout: 6000, readTimeout: 10000, responseType: 'text', ...opts });
  }

  async function fetchText(url, headers = {}, timeoutMs = 8000) {
    const res = await http({ url, headers: { 'User-Agent': UA, ...headers }, readTimeout: Math.max(6000, Math.round(timeoutMs)) });
    if (!(res.status >= 200 && res.status < 300)) throw new Error('HTTP ' + res.status);
    if (res.data === undefined || res.data === null || res.data === '') throw new Error('Empty response');
    return typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
  }

  async function fetchJson(url, timeoutMs = 6000) {
    const res = await http({ url, headers: { 'User-Agent': UA, 'Accept': 'application/json' }, readTimeout: Math.max(6000, Math.round(timeoutMs)) });
    if (!(res.status >= 200 && res.status < 300)) throw new Error('HTTP ' + res.status);
    if (typeof res.data === 'string') {
      try { return JSON.parse(res.data); } catch (e) { throw new Error('Bad JSON'); }
    }
    return res.data;
  }

  function stripDataUrl(s) {
    return String(s || '').replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  }

  function sniffImageType(b64) {
    try {
      const bin = atob(String(b64).slice(0, 16));
      if (bin.length > 11) {
        const b0 = bin.charCodeAt(0), b1 = bin.charCodeAt(1);
        if (b0 === 0x89 && b1 === 0x50) return 'image/png';
        if (b0 === 0x47 && b1 === 0x49) return 'image/gif';
        if (b0 === 0x52 && b1 === 0x49) return 'image/webp';
      }
    } catch (e) {}
    return 'image/jpeg';
  }

  async function fetchImageData(url, timeoutMs = 12000) {
    const res = await http({ url, headers: { 'User-Agent': UA, 'Accept': 'image/*,*/*' }, responseType: 'blob', readTimeout: timeoutMs });
    if (!(res.status >= 200 && res.status < 300)) throw new Error('HTTP ' + res.status);
    if (typeof res.data !== 'string' || !res.data) throw new Error('Not an image');
    const b64 = stripDataUrl(res.data);
    if (b64.length > 17 * 1024 * 1024) throw new Error('Image too large');
    const h = res.headers || {};
    const ct = String(h['Content-Type'] || h['content-type'] || '').split(';')[0].trim().toLowerCase();
    const type = ct.startsWith('image/') ? ct : sniffImageType(b64);
    return 'data:' + type + ';base64,' + b64;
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

  /* ---------- image search: posters + stills ---------- */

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
    const html = await fetchText('https://letterboxd.com/s/search/films/' + enc + '/', {
      ...LB_HEADERS,
      'Referer': 'https://letterboxd.com/search/films/' + enc + '/',
      'X-Requested-With': 'XMLHttpRequest',
    }, 10000);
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
        const page = await fetchText('https://letterboxd.com/film/' + f.slug + '/', LB_HEADERS, 10000);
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
  async function lbFeed(user) {
    return await fetchText('https://letterboxd.com/' + user + '/rss/', {
      ...LB_HEADERS,
      'Accept': 'application/rss+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.5',
      'Referer': 'https://letterboxd.com/' + user + '/',
    }, 12000);
  }

  async function lbPoster(slug) {
    const page = await fetchText('https://letterboxd.com/film/' + slug + '/', LB_HEADERS, 10000);
    const po = page.match(/https:\/\/a\.ltrbxd\.com\/resized\/film-poster\/[^"'\s]+?\.jpg\?v=[a-z0-9]+/i);
    if (!po) throw new Error('No poster found');
    return unescapeHtml(po[0]);
  }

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

  let progressCb = null;

  async function searchImages(query, tmdbKey, fanartKey, reqId) {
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
    let seq = 0, pending = jobs.length, active = 0, finished = false, resolveAll, emitTimer = null;
    const allDone = new Promise(r => { resolveAll = r; });
    const sendItems = () => got.filter(t => t.data).sort((a, b) => a.seq - b.seq)
      .map(t => ({ source: t.source, kind: t.kind, label: t.label, data: t.data }));
    const emitLater = () => {
      if (emitTimer || finished || !progressCb) return;
      emitTimer = setTimeout(() => {
        emitTimer = null;
        if (finished || !progressCb) return;
        try { progressCb({ reqId, items: sendItems(), errors: errors.slice() }); } catch (e) {}
      }, 400);
    };
    // Images start downloading as soon as their source's list arrives, so slow lookups overlap with downloads.
    const pump = () => {
      if (finished) return;
      while (active < 8 && queue.length) {
        const task = queue.shift();
        active++;
        fetchImageData(task.url, 12000).then(data => {
          task.data = data;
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
        errors.push({ source, message: err.message || String(err) });
        pending--;
        pump();
      });
    }
    await Promise.race([allDone, sleep(45000)]);
    finished = true;
    if (emitTimer) { clearTimeout(emitTimer); emitTimer = null; }
    const items = sendItems();
    return { ok: items.length > 0, items, errors };
  }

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

  async function imdbGql(query) {
    const res = await http({ method: 'POST', url: IMDB_GQL, headers: { 'User-Agent': UA, ...GQL_HEADERS }, data: JSON.stringify({ query }), readTimeout: 15000 });
    if (!(res.status >= 200 && res.status < 300)) throw new Error('HTTP ' + res.status);
    let data = res.data;
    if (typeof data === 'string') {
      try { data = JSON.parse(data); } catch (e) { throw new Error('Bad JSON'); }
    }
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

  async function imdbClipMp4Options(id) {
    const data = await imdbGql('query { video(id: "' + id + '") { id playbackURLs { url videoDefinition mimeType } } }');
    const list = (data.video && data.video.playbackURLs) || [];
    const rank = d => (d === 'DEF_480p' ? 0 : d === 'DEF_720p' ? 1 : d === 'DEF_SD' ? 2 : d === 'DEF_1080p' ? 3 : 4);
    return list
      .filter(p => p && p.mimeType === 'video/mp4' && /^https:\/\/imdb-video\.media-imdb\.com\//.test(p.url || ''))
      .sort((a, b) => rank(a.videoDefinition) - rank(b.videoDefinition));
  }

  async function fetchClip(payload) {
    try {
      const id = String((payload && payload.id) || '');
      if (!/^vi\d+$/.test(id)) throw new Error('Bad clip id');
      const FS = Plugins.Filesystem;
      if (!FS) throw new Error('Storage unavailable');
      const path = 'clips/' + id + '.mp4';
      let has = false;
      try { const st = await FS.stat({ path, directory: 'CACHE' }); has = !!(st && st.size > 50000); } catch (e) {}
      if (!has) {
        const opts = await imdbClipMp4Options(id);
        if (!opts.length) throw new Error('No playable MP4 for this clip');
        // Phones: take the best quality that fits comfortably in memory, else the smallest available.
        let picked = null, smallest = null;
        for (const o of opts) {
          let len = 0;
          try {
            const h = await http({ method: 'HEAD', url: o.url, headers: { 'User-Agent': UA }, readTimeout: 12000 });
            if (h.status >= 200 && h.status < 300) len = Number((h.headers && (h.headers['Content-Length'] || h.headers['content-length'])) || 0);
          } catch (e) {}
          if (len && (!smallest || len < smallest.len)) smallest = { o, len };
          if (len && len <= 45 * 1024 * 1024) { picked = o; break; }
        }
        if (!picked) picked = smallest && smallest.len ? smallest.o : opts[0];
        const res = await http({ url: picked.url, headers: { 'User-Agent': UA, 'Accept': 'video/*,*/*' }, responseType: 'blob', readTimeout: 180000 });
        if (!(res.status >= 200 && res.status < 300)) throw new Error('HTTP ' + res.status);
        const b64 = stripDataUrl(String(res.data || ''));
        if (b64.length < 10000) throw new Error('Download was empty');
        if (b64.length > 68 * 1024 * 1024) throw new Error('Clip too large');
        await FS.writeFile({ path, data: b64, directory: 'CACHE', recursive: true });
      }
      const u = await FS.getUri({ path, directory: 'CACHE' });
      let url = u && u.uri;
      if (!url) throw new Error('Could not open the clip');
      if (typeof Cap.convertFileSrc === 'function') url = Cap.convertFileSrc(url);
      return { ok: true, url };
    } catch (err) {
      return { ok: false, error: (err && err.message) || String(err) };
    }
  }

  async function searchClips(payload) {
    try {
      const p = typeof payload === 'string' ? { q: payload } : (payload || {});
      const q = String(p.q || '').trim();
      if (q.length < 2) return { ok: false, items: [], error: 'Type a title to search' };
      return { ok: true, items: await imdbClipList(q, p.id, metaFrom({ t: q, y: p.y, kind: p.kind, id: p.id })) };
    } catch (err) {
      return { ok: false, items: [], error: (err && err.message) || String(err) };
    }
  }

  /* ---------- saving images ---------- */

  async function saveFiles(files) {
    const FS = Plugins.Filesystem;
    if (!FS) return { ok: false, error: 'Storage unavailable' };
    const b64Of = f => stripDataUrl(f.data);
    const targets = [
      ['EXTERNAL_STORAGE', 'Download/FilmStoryMaker/', 'Downloads/FilmStoryMaker'],
      ['DOCUMENTS', 'FilmStoryMaker/', 'Documents/FilmStoryMaker'],
    ];
    for (const [directory, prefix, label] of targets) {
      try {
        for (const f of files) {
          await FS.writeFile({ path: prefix + f.name, data: b64Of(f), directory, recursive: true });
        }
        return { ok: true, count: files.length, dir: label, message: `Saved ${files.length} image${files.length > 1 ? 's' : ''} to ${label}` };
      } catch (e) {}
    }
    try {
      const uris = [];
      for (const f of files) {
        await FS.writeFile({ path: f.name, data: b64Of(f), directory: 'CACHE' });
        const u = await FS.getUri({ path: f.name, directory: 'CACHE' });
        uris.push(u.uri);
      }
      const SH = Plugins.Share;
      if (SH) await SH.share({ title: 'Film Story Maker', dialogTitle: 'Save or share your images', files: uris });
      return { ok: true, count: files.length, dir: 'your apps', message: 'Choose where to save your images' };
    } catch (e) {
      return { ok: false, error: e.message || String(e) };
    }
  }

  /* ---------- saving the 20 s video ---------- */

  async function saveVideo(file) {
    const FS = Plugins.Filesystem;
    if (!FS) return { ok: false, error: 'Storage unavailable' };
    const name = String((file && file.name) || 'film-story-maker-20s.webm').replace(/[\\/:*?"<>|]/g, '-');
    const b64 = stripDataUrl(file && file.data);
    const targets = [
      ['EXTERNAL_STORAGE', 'Download/FilmStoryMaker/', 'Downloads/FilmStoryMaker'],
      ['DOCUMENTS', 'FilmStoryMaker/', 'Documents/FilmStoryMaker'],
    ];
    for (const [directory, prefix, label] of targets) {
      try {
        await FS.writeFile({ path: prefix + name, data: b64, directory, recursive: true });
        return { ok: true, path: label + '/' + name, message: `Video saved to ${label}/${name}` };
      } catch (e) {}
    }
    try {
      await FS.writeFile({ path: name, data: b64, directory: 'CACHE' });
      const u = await FS.getUri({ path: name, directory: 'CACHE' });
      const SH = Plugins.Share;
      if (SH) await SH.share({ title: 'Film Story Maker', dialogTitle: 'Save or share your video', files: [u.uri] });
      return { ok: true, path: 'share sheet', message: 'Choose where to save your video' };
    } catch (e) {
      return { ok: false, error: e.message || String(e) };
    }
  }

  /* ---------- self-update (GitHub Releases) ---------- */

  const REPO = 'naonly26/film-story-maker';

  function newerVersion(a, b) {
    const x = String(a || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
    const y = String(b || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      const d = (x[i] || 0) - (y[i] || 0);
      if (d) return d > 0;
    }
    return false;
  }

  async function getAppVersion() {
    const P = Plugins.AppUpdater;
    if (P && P.getVersion) {
      try {
        const r = await P.getVersion();
        if (r && r.versionName) return String(r.versionName);
      } catch (e) {}
    }
    return '';
  }

  async function latestRelease() {
    // GitHub's unauthenticated REST API allows only 60 requests/hour per IP, and mobile carriers share
    // IPs, so the plain web redirect (/releases/latest -> /releases/tag/vX.Y.Z) is tried first; the API is the fallback.
    try {
      const r = await http({ url: `https://github.com/${REPO}/releases/latest`, headers: { 'User-Agent': UA, Accept: 'text/html' }, readTimeout: 12000 });
      const m = String((r && r.url) || '').match(/\/releases\/tag\/([^/?#]+)/);
      if (r && r.status === 200 && m) {
        const tag = decodeURIComponent(m[1]);
        return { latest: tag.replace(/^v/i, ''), apkUrl: `https://github.com/${REPO}/releases/download/${tag}/FilmStoryMaker-android.apk`, size: 0 };
      }
    } catch (e) {}
    const res = await http({ url: `https://api.github.com/repos/${REPO}/releases/latest`, headers: { 'User-Agent': UA, Accept: 'application/vnd.github+json' }, readTimeout: 12000 });
    if (res.status !== 200) throw new Error('HTTP ' + res.status);
    let j = res.data;
    if (typeof j === 'string') j = JSON.parse(j);
    const apk = (j.assets || []).find(a => /\.apk$/i.test(a.name || ''));
    return { latest: String(j.tag_name || '').replace(/^v/i, ''), apkUrl: apk ? apk.browser_download_url : '', size: apk ? apk.size : 0 };
  }

  async function checkForUpdate() {
    try {
      const rel = await latestRelease();
      const current = await getAppVersion();
      return {
        ok: true,
        current,
        latest: rel.latest,
        hasUpdate: !!rel.apkUrl && !!current && newerVersion(rel.latest, current),
        apkUrl: rel.apkUrl,
        size: rel.size,
      };
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  }

  async function launchInstaller() {
    const uri = (await Plugins.Filesystem.getUri({ path: 'fsm-update.apk', directory: 'CACHE' })).uri;
    const r = await Plugins.AppUpdater.install({ uri });
    if (r && r.needPermission) return { ok: false, needPermission: true };
    return { ok: true };
  }

  async function downloadUpdate(url, version) {
    try {
      if (!Plugins.AppUpdater || !Plugins.AppUpdater.install) return { ok: false, error: 'Updater not available' };
      if (!Plugins.Filesystem) return { ok: false, error: 'Storage unavailable' };
      const res = await Http.request({ method: 'GET', url, responseType: 'blob', connectTimeout: 15000, readTimeout: 180000, headers: { 'User-Agent': UA } });
      if (res.status !== 200) return { ok: false, error: 'Download failed (HTTP ' + res.status + ')' };
      const b64 = stripDataUrl(String(res.data || ''));
      if (b64.length < 10000) return { ok: false, error: 'Download was empty' };
      await Plugins.Filesystem.writeFile({ path: 'fsm-update.apk', data: b64, directory: 'CACHE' });
      const out = await launchInstaller();
      return out.ok ? { ok: true, version: version || '' } : out;
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  }

  async function installDownloaded() {
    try {
      if (!Plugins.AppUpdater || !Plugins.AppUpdater.install) return { ok: false, error: 'Updater not available' };
      return await launchInstaller();
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  }

  /* ---------- share / clipboard ---------- */

  async function shareImage(files, text) {
    const FS = Plugins.Filesystem;
    const SH = Plugins.Share;
    if (!FS || !SH) return { ok: false, error: 'Sharing unavailable' };
    try {
      const uris = [];
      for (const f of files) {
        await FS.writeFile({ path: f.name, data: stripDataUrl(f.data), directory: 'CACHE' });
        const u = await FS.getUri({ path: f.name, directory: 'CACHE' });
        uris.push(u.uri);
      }
      const opts = { title: 'Film Story Maker', dialogTitle: 'Share to…', files: uris };
      if (text) opts.text = text;
      await SH.share(opts);
      return { ok: true };
    } catch (err) {
      const msg = String((err && err.message) || err);
      if (/cancel/i.test(msg)) return { ok: false, canceled: true };
      return { ok: false, error: msg };
    }
  }

  // Instagram's share sheet has no "Story" target, so hand the image to Instagram's ADD_TO_STORY intent directly.
  async function shareStory(dataUrl, ext) {
    const FS = Plugins.Filesystem;
    const ST = Plugins.StoryShare;
    if (!FS || !ST) return { ok: false, error: 'Story sharing unavailable' };
    try {
      const file = /^png$/i.test(String(ext || '')) ? 'fsm-story.png' : 'fsm-story.jpg';
      await FS.writeFile({ path: file, data: stripDataUrl(dataUrl), directory: 'CACHE' });
      const u = await FS.getUri({ path: file, directory: 'CACHE' });
      const r = await ST.shareStory({ uri: u.uri });
      return { ok: !!(r && r.ok), error: (r && r.error) || '' };
    } catch (err) {
      const msg = String((err && err.message) || err);
      if (/ActivityNotFound|No Activity found/i.test(msg)) return { ok: false, error: 'not_installed' };
      return { ok: false, error: msg };
    }
  }

  async function copyText(text) {
    const s = String(text == null ? '' : text);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(s);
        return { ok: true };
      }
    } catch (e) {}
    try {
      const ta = document.createElement('textarea');
      ta.value = s;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok ? { ok: true } : { ok: false, error: 'Copy not supported' };
    } catch (e) {
      return { ok: false, error: e.message || String(e) };
    }
  }

  window.filmApp = {
    saveFiles,
    saveVideo,
    shareImage,
    shareStory,
    copyText,
    checkForUpdate,
    downloadUpdate,
    installDownloaded,
    searchTitles: async q => {
      q = String(q || '').trim();
      if (q.length < 2) return { ok: true, results: [] };
      try {
        return { ok: true, results: await searchTitles(q) };
      } catch (err) {
        return { ok: false, error: err.message, results: [] };
      }
    },
    fetchImage: async url => {
      try {
        const u = new URL(String(url));
        if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Only http(s) URLs');
        return { ok: true, data: await fetchImageData(u.toString(), 15000) };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },
    searchImages,
    onImagesProgress: cb => { progressCb = cb; },
    searchClips,
    fetchClip,
    lbFeed: async user => {
      try {
        const u = String(user || '').trim().replace(/^@+/, '');
        if (!/^[A-Za-z0-9_-]{1,40}$/.test(u)) throw new Error('Bad username');
        return { ok: true, xml: await lbFeed(u) };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },
    lbPoster: async slug => {
      try {
        const s = String(slug || '').replace(/^\/+|\/+$/g, '');
        if (!/^[A-Za-z0-9_-]{1,120}$/.test(s)) throw new Error('Bad film');
        return { ok: true, url: await lbPoster(s) };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },
  };
})();
