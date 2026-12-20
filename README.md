# Film Story Maker

A small app (Windows desktop via Electron, plus Android via Capacitor) for turning film and series stills into
social-ready images: Instagram Story grids, 4:5 posts, carousels, X header
banners, landscape thumbnails, 2:3 pins and A4 posters — with a
Letterboxd-style poster card (poster, title, star rating) laid over the layout.

## Features

- **Layouts / sizes**
  - Instagram: Story 3-grid, Story 2 rows, Story 3 columns, Story mosaic, Post 4:5 3-grid, Post 1:1, Carousel 4:5 (cover + 3 stills)
  - More sizes: Post 1:1 3-grid, Landscape 16:9 (YouTube / X post), X header banner 1500×500, Banner 1200×630, Poster 2:3 (Pinterest), Poster A4
- **Stills**: upload or drag-and-drop up to 3 stills; drag to move, scroll to zoom, drop anywhere on a slot
- **Poster card**: upload a poster, type the film/series title, set the rating; drag to move, scroll to resize; optional plain "card style" toggle
- **Title search**: live suggestions for films, series and mini-series in any language (IMDb suggestions; TVMaze + iTunes fallback in the browser)
- **Auto poster**: picking a title from the suggestions automatically downloads its poster
- **Find posters & stills online**: searches IMDb, Letterboxd, TVMaze, iTunes, Shot.Cafe, FilmGrab and Movie Screencaps for posters, backdrops and HD film stills. Optional free API keys add even more: TMDB (lots more posters & stills) and Fanart.tv (1080p backdrops, posters, clearart). Click an image to use it as the poster card or as Still 1–3. API keys are stored only on your PC
- **Export**: JPG or PNG at full canvas resolution; carousels export every slide

## Files

- `index.html` — the whole UI and canvas editor
- `main.js` — Electron main process: window, file saving, title search and online image search
- `preload.js` — context bridge for the IPC calls
- `bridge.js` — Android app bridge: same online search and saving, using Capacitor's native HTTP, filesystem and share sheet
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

- **Install:** open the latest release on your phone (Releases → `FilmStoryMaker-android.apk`), download it and tap it. Allow "install unknown apps" for your browser when asked. To update, install the newer APK over the old one.
- **Builds:** every push to `main` builds a debug APK; the APK is attached as a downloadable artifact on the workflow run (Artifacts expire, Releases do not).
- **New version:** push a tag like `v1.0.1` to publish a new Release with the APK attached.
- **Saving images:** "Download" saves to `Downloads/FilmStoryMaker` on the phone (or opens the Android share sheet if the phone blocks that folder).
- **Building locally (optional):** needs Node.js, JDK 21 and the Android SDK: `npm install`, copy `index.html` and `bridge.js` into `www/`, `npx cap sync android`, then `cd android && ./gradlew assembleDebug`.

## Credits and disclaimer

- Title search uses IMDb suggestion data, plus TVMaze and iTunes as fallback sources.
- Online poster/still search uses IMDb, Letterboxd, TVMaze, iTunes, Shot.Cafe, FilmGrab and Movie Screencaps; TMDB and Fanart.tv are used only when you supply your own free API key.
- Shot.Cafe, FilmGrab and Movie Screencaps state that their images are offered for educational, research and reference purposes; check each site's terms before using their stills in public or commercial posts.
- Poster and still images are the property of their respective copyright owners; this app only downloads the images you choose to use.
- This product uses the TMDB API but is not endorsed or certified by TMDB.
