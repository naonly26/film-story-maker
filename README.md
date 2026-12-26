# Film Story Maker

A small app (Windows desktop via Electron, plus Android via Capacitor) for turning film and series stills into
social-ready images: Instagram Story grids, 4:5 posts, carousels, X header
banners, landscape thumbnails, 2:3 pins and A4 posters — with a
Letterboxd-style poster card (poster, title, star rating) laid over the layout.

## Features

- **Layouts / sizes**
  - **Custom · free boxes** (1080×1920): place 1–3 frame boxes anywhere in pixels — Still 1–3 fill Box 1–3. Drag a box's edge to move it, its corners to resize, drag inside to pan the still, or type exact X / Y / W / H in the Stills tab. Delete a box to leave its space blank, or tap a dimmed "+ Box" to add it back (at least one box stays). Empty boxes are left blank in exports
  - Instagram: Story 3-grid, Story backdrop (one full-frame still behind a centred poster card — like a CineCard story: Still 1 fills the 9:16 frame and the poster, title and stars sit on top; here Still 1 *is* the background — the picker's Backdrop button and the Background sliders fill it), Story 2 rows, Story 3 columns, Story mosaic, Story film strip (35mm, 3 perforated frames), Post 4:5 3-grid, Post 1:1, Carousel 4:5 (cover + 3 stills)
  - More sizes: Post 1:1 3-grid, Post 1:1 vertical (1080×1920 — the 1:1 3-grid centred on a Story/TikTok/Shorts frame; the top and bottom bars use dark or your backdrop), Landscape 16:9 (YouTube / X post), X header banner 1500×500, Banner 1200×630, Poster 2:3 (Pinterest), Poster A4
- **Grouped sidebar**: the Poster style, Position & size, Film details and Text on image sections fold under their headers, and the rarer layout tweaks (backdrop, film grain, vignette, story safe-zone guide, presets) sit in a collapsed **More options** fold in the Layout tab. Each folded header shows a short summary of what is set (e.g. "Tile · poster on blurred still", "300px · 50% / 50%", "Grain 20% · 1 preset"), and the open/closed state is remembered on the device. A film bar at the top of the Poster panel stays pinned while you scroll and shows the current poster thumbnail, title and stars — click it to jump back to the film fields
- **Stills**: upload or drag-and-drop up to 3 stills plus an optional **Backdrop** (Stills tab, or the Backdrop button in the picker): one image drawn full-frame behind any layout — grids, tiles and the poster card stay on top, and it replaces the generated Poster silhouette / Colour reflect backgrounds. Drag to move, scroll to zoom, drop anywhere on a slot (outside the slots on a free area sets the Backdrop). In the Stills tab, **Background left / right**, **Background up / down** and **Background zoom** sliders move the background even when stills cover it, and **Reset position** puts the poster, background and title logo back in their default places
- **Clips & trailers in a still**: the picker also lists IMDb trailers, previews and clips for the title (with ▶ badge and runtime). Tap a clip's Still 1–3 to put it in that slot — it plays muted on loop in the preview while the other stills can hold images, so e.g. Still 1 = still, Still 2 = clip, Still 3 = poster. Tap the clip on the preview or use Play/Pause in the Stills tab to pause it; drag the slider to pick the exact frame. Exports (Download / Copy / Share) use the frame on screen; the last frame position is restored with your session
- **Poster card & poster style**: upload a poster, type the film/series title, set the rating; drag to move, scroll to resize, or use the **Poster left / right**, **Poster up / down** and **Poster size** sliders in the Poster tab (handy on the phone; **Reset position** puts it back); click the left or right half of a star for half-star ratings (click a half again to clear it). Pick a **Poster style**: *Card* (dark plaque + Letterboxd footer), *Clean card* (rounded poster with title and stars underneath, no plaque), *Slim caption* (title and stars only, no poster art — with an optional dark scrim behind the text), *Tile* (the poster takes over one grid/story cell; **Tile look** lets you pick poster on the blurred still behind the tile, poster on blur + title ★, full-bleed poster, full-bleed + title ★, or caption only (title ★ on the still); **Backdrop light** brightens the blurred backdrop behind the poster and **Blue behind poster** cools it down; **Colour match** gently blends the poster and the stills' colours, and "Move poster to best colour cell" jumps to the closest-matching still; scroll or pinch the poster to zoom it inside its cell, drag the tile over another cell to move it there), or *Plain poster*. Optional **Backdrop** (Layout tab → More options): "Poster silhouette" frames the layout in the poster's dominant colour with a giant tilted poster silhouette, or "Colour reflect" blurs the colours of your stills behind an inset frame
- **Text on image**: optional text overlay for any layout — styles: Serif quote, Bold caption (pill), Poster title; Small/Medium/Large; drag it on the preview to move, scroll or pinch to resize, or use the **Text left / right**, **Text up / down** and **Text size** sliders in the Poster tab (handy on the phone). Included in exports
- **Film details & review**: optional lines under the stars on the poster card (Card, Clean card, Slim caption and the Tile captions): year, director, runtime, a watched-date line, ♥ Liked and ↻ Rewatch chips, plus a short review that wraps to fit — Serif italic, Sans or Mono font, with a size slider (70–140%). The card grows to fit; empty fields are skipped. Included in exports
- **Title logo**: tapping **Title logo image** in the Poster tab opens the online picker straight on the film titled above (no phone file browser) with its title logos first (TMDB and Fanart.tv); **Upload logo…** / **Upload poster…** inside the picker open your own files when you want them. Pick a logo and tap Title logo to put it on the poster card in place of the title text (toggle it on or off in the Poster tab); a **Logo left / right** slider shifts it. Every image card — logos included — offers Poster, Still 1–3, Backdrop and Title logo
- **Film grain & vignette**: sliders under **More options** in the Layout tab (0–100%) add film grain and darkened corners over the finished image. Included in exports
- **Watermark**: optional @handle in any corner, remembered on the device; on story formats it sits above the bottom UI band
- **Presets & last session**: save the current look (layout, poster style, backdrop, details & review style, title logo, film grain & vignette, text style, watermark, file format) as a named preset in the Layout tab under **More options** and apply it with one tap; the app reopens with your last stills, poster, text, rating, caption, details & review, title logo, film grain & vignette, custom box positions (including deleted boxes), tile look/zoom, colour match, backdrop light/blue and settings
- **Story safe-zone guide**: toggle (Layout tab → More options, story formats only) that shades the top and bottom bands the Instagram story UI covers, so you can keep the poster card clear of them. Preview only — never exported
- **Caption helper**: auto-writes a caption (title, rating, hashtags) that follows the title/rating as you change them; edit it by hand and it stops touching it; "New hashtags" shuffles the set; "Copy caption" copies it to the clipboard
- **Title search**: live suggestions for films, series and mini-series in any language (IMDb suggestions; TVMaze + iTunes fallback in the browser)
- **Auto poster**: picking a title from the suggestions automatically downloads its poster
- **Find posters, stills & clips online**: searches IMDb, Letterboxd, TVMaze, iTunes, Shot.Cafe, FilmGrab and Movie Screencaps for posters, backdrops and HD film stills, plus IMDb clips & trailers for the same title. Optional free API keys add even more: TMDB (lots more posters & stills, plus title logos) and Fanart.tv (1080p backdrops, posters, logos). Click an image or clip, then choose Poster, Still 1–3, Backdrop or Title logo — the window stays open so you can pick as many as you like before pressing Close. After you choose a film/series from the title list, every source is scoped to that exact title — same name, same year and same film/series type — so e.g. Frankenstein (2025) only shows 2025 posters, stills, logos and clips, never the 1931 film or Lisa Frankenstein; "Search … anyway" still runs the looser search. On the phone, the picker is one tap from the Title logo and Poster rows (connected to the film titled above), from the Stills tab, and it keeps clear of the status bar, camera cutout and gesture bar. API keys are stored only on this device. Downloaded clips are cached on the device (newest 8 kept)
- **Pick from your Letterboxd**: tap "Pick a film from Letterboxd…" in the Poster tab, type your Letterboxd username and tap Load to see your latest 20 diary/logged entries as poster cards with your star ratings. **Import export…** reads the .zip from Letterboxd → Settings → Data → Export your data (or a single watchlist.csv / diary.csv) to get your full watchlist and diary, saved on this device. Tap any film — or **Surprise me** for a random pick — and the app fills the title, rating, year, watched date, ♥ Liked / ↻ Rewatch and a short review, and downloads its poster. The username and imported lists stay on this device
- **Export**: JPG or PNG at full canvas resolution; carousels export every slide. With a clip in a still, the Export tab also shows **Export 20 s video**: it records the finished layout as a video (MP4 with H.264 + AAC sound, falling back to WebM if MP4 isn't available) — your clips play for 20 seconds from the frame picked in their sliders while the other cells stay still, and their sound is recorded into the file without playing through the speakers. It runs in real time, so keep the window visible. Desktop opens a save dialog (defaulting to Downloads); on Android it saves to Downloads/FilmStoryMaker or opens the share sheet
- **Share / Copy button**: next to the format picker in the bottom dock — on Android it opens the share sheet with the current slide (pick Instagram or any other app); on Windows it copies the slide to the clipboard so you can paste it anywhere. On Android a **Story** button sits next to Share and posts the slide straight into Instagram's Story editor (no share sheet needed — Instagram opens with the image as your story; if Instagram isn't installed the app tells you)

## Files

- `index.html` — the whole UI and canvas editor
- `main.js` — Electron main process: window, file saving, title search, online image search and clip download (plus a loopback media server for clips)
- `preload.js` — context bridge for the IPC calls
- `bridge.js` — Android app bridge: same online search, clip download and saving, using Capacitor's native HTTP, filesystem and share sheet
- `capacitor.config.json`, `android/`, `assets/` — Android app project (Capacitor) and its icon/splash sources
- `package.json` — app metadata for Electron and Capacitor
- `icon.ico` — Windows app icon

## Running from source

Requires Node.js and Electron:

```
npm install --save-dev electron
npx electron .
```

## Android app

The Android version reuses `index.html` inside a Capacitor WebView and is built
in the cloud by GitHub Actions (`.github/workflows/android.yml`) — no Android
Studio needed.

- **Install:** open the latest release on your phone (Releases → `FilmStoryMaker-android.apk`), download it and tap it. Allow "install unknown apps" for your browser when asked.
- **Auto update:** the app checks the latest GitHub Release on launch (and via Export → "Check for updates"). When a newer version is out, a bar appears under the tabs — tap **Install** and the app downloads the APK and opens the Android installer itself. The first time, Android asks you to allow "Install unknown apps" for Film Story Maker; tap Continue afterwards. (Versions before 1.2.0 don't have this, so the 1.2.0 APK has to be installed manually once.)
- **Builds:** every push to `main` builds a debug APK; the APK is attached as a downloadable artifact on the workflow run (Artifacts expire, Releases do not).
- **New version:** bump `versionCode`/`versionName` in `android/app/build.gradle`, then push a tag like `v1.2.0` to publish a new Release with the APK attached (the update feed is GitHub's latest-release endpoint, so the newest tag is what phones pick up).
- **Saving images:** "Download" saves to `Downloads/FilmStoryMaker` on the phone (or opens the Android share sheet if the phone blocks that folder). "Share" in the dock sends the current slide straight to the Android share sheet.
- **Building locally (optional):** needs Node.js, JDK 21 and the Android SDK: `npm install`, copy `index.html` and `bridge.js` into `www/`, `npx cap sync android`, then `cd android && ./gradlew assembleDebug`.

## Credits and disclaimer

- Title search uses IMDb suggestion data, plus TVMaze and iTunes as fallback sources.
- Online poster/still search uses IMDb, Letterboxd, TVMaze, iTunes, Shot.Cafe, FilmGrab and Movie Screencaps; TMDB and Fanart.tv are used only when you supply your own free API key.
- Shot.Cafe, FilmGrab and Movie Screencaps state that their images are offered for educational, research and reference purposes; check each site's terms before using their stills in public or commercial posts.
- Clip search and playback use IMDb's public clip data; clips are streamed for preview and cached locally when you pick one. They are not meant to be re-uploaded — exports capture a single frame.
- The Letterboxd picker reads your public Letterboxd activity feed and the data export you choose to import; it is not affiliated with Letterboxd.
- Poster, still and clip content is the property of their respective copyright owners; this app only downloads the media you choose to use.
- This product uses the TMDB API but is not endorsed or certified by TMDB.
