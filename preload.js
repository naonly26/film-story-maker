const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('filmApp', {
  saveFiles: (files) => ipcRenderer.invoke('save-files', files),
  saveVideo: (file) => ipcRenderer.invoke('save-video', file),
  copyImage: (dataUrl) => ipcRenderer.invoke('copy-image', dataUrl),
  copyText: (text) => ipcRenderer.invoke('copy-text', text),
  searchTitles: (q) => ipcRenderer.invoke('search-titles', q),
  fetchImage: (url) => ipcRenderer.invoke('fetch-image', url),
  searchImages: (q, tmdbKey, fanartKey, reqId) => ipcRenderer.invoke('search-images', q, tmdbKey, fanartKey, reqId),
  onImagesProgress: (cb) => { ipcRenderer.on('images-progress', (e, p) => cb(p)); },
  searchClips: (payload) => ipcRenderer.invoke('search-clips', payload),
  fetchClip: (payload) => ipcRenderer.invoke('fetch-clip', payload),
  lbFeed: (user) => ipcRenderer.invoke('lb-feed', user),
  lbPoster: (slug) => ipcRenderer.invoke('lb-poster', slug),
});
