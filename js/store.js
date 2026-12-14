/* Хранилище: проекты и исходные аудиофайлы в IndexedDB. Всё остаётся на устройстве. */
const DB = 'volna', VER = 1;
let dbp = null;
export let available = true;

function open() {
  return new Promise((res, rej) => {
    if (!('indexedDB' in window)) return rej(new Error('no indexedDB'));
    const r = indexedDB.open(DB, VER);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('projects', { keyPath: 'id' });
      d.createObjectStore('assets', { keyPath: 'id' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
const db = () => dbp || (dbp = open().catch((e) => { available = false; throw e; }));
const tx = (store, mode, fn) => db().then((d) => new Promise((res, rej) => {
  const t = d.transaction(store, mode);
  const r = fn(t.objectStore(store));
  t.oncomplete = () => res(r && r.result);
  t.onerror = () => rej(t.error);
  t.onabort = () => rej(t.error || new Error('abort'));
}));

export const putProject = (p) => tx('projects', 'readwrite', (s) => s.put(p));
export const getProject = (id) => tx('projects', 'readonly', (s) => s.get(id));
export const listProjects = () => tx('projects', 'readonly', (s) => s.getAll());
export const delProject = (id) => tx('projects', 'readwrite', (s) => s.delete(id));
export const putAsset = (a) => tx('assets', 'readwrite', (s) => s.put(a));
export const getAsset = (id) => tx('assets', 'readonly', (s) => s.get(id));
export const delAsset = (id) => tx('assets', 'readwrite', (s) => s.delete(id));

export async function usage() {
  try { return navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : null; }
  catch (e) { return null; }
}
export function persist() {
  try { return navigator.storage && navigator.storage.persist ? navigator.storage.persist() : Promise.resolve(false); }
  catch (e) { return Promise.resolve(false); }
}
