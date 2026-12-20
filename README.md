# Film Story Maker

A small Windows desktop app (Electron) for turning film and series stills into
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
- `package.json` — app metadata for Electron
- `icon.ico` — app icon

## Running from source

Requires Node.js and Electron:

```
npm install --save-dev electron
npx electron .
```

## Credits and disclaimer

- Title search uses IMDb suggestion data, plus TVMaze and iTunes as fallback sources.
- Online poster/still search uses IMDb, Letterboxd, TVMaze, iTunes, Shot.Cafe, FilmGrab and Movie Screencaps; TMDB and Fanart.tv are used only when you supply your own free API key.
- Shot.Cafe, FilmGrab and Movie Screencaps state that their images are offered for educational, research and reference purposes; check each site's terms before using their stills in public or commercial posts.
- Poster and still images are the property of their respective copyright owners; this app only downloads the images you choose to use.
- This product uses the TMDB API but is not endorsed or certified by TMDB.
