const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('filmApp', {
  saveFiles: (files) => ipcRenderer.invoke('save-files', files),
  searchTitles: (q) => ipcRenderer.invoke('search-titles', q),
  fetchImage: (url) => ipcRenderer.invoke('fetch-image', url),
  searchImages: (q, tmdbKey, fanartKey) => ipcRenderer.invoke('search-images', q, tmdbKey, fanartKey),
});
