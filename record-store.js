/* 声 · 画 · 三维 — 往期绘卷本地存档
 *
 * 元数据与音频分两个 object store，列表只读 records，回放时才取 audio。
 * 纯浏览器 IndexedDB，无服务器依赖；window.RecordStore 供 audifice.js / past_page.html 共用。
 */
(function (global) {
  'use strict';

  const DB_NAME = 'audifice-records';
  const DB_VERSION = 1;
  const META = 'records';
  const AUDIO = 'audio';

  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!global.indexedDB) { reject(new Error('IndexedDB is not available')); return; }
      let req;
      try { req = global.indexedDB.open(DB_NAME, DB_VERSION); }
      catch (e) { reject(e); return; }
      req.onupgradeneeded = function () {
        const db = req.result;
        if (!db.objectStoreNames.contains(META)) {
          const st = db.createObjectStore(META, { keyPath: 'id' });
          if (!st.indexNames.contains('createdAt')) st.createIndex('createdAt', 'createdAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(AUDIO)) {
          db.createObjectStore(AUDIO, { keyPath: 'id' });
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('IndexedDB open failed')); };
      req.onblocked = function () { reject(new Error('IndexedDB open blocked')); };
    }).catch(function (e) { dbPromise = null; throw e; });
    return dbPromise;
  }

  function reqP(req) {
    return new Promise(function (resolve, reject) {
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('IndexedDB request failed')); };
    });
  }

  function txDone(tx) {
    return new Promise(function (resolve, reject) {
      tx.oncomplete = function () { resolve(true); };
      tx.onerror = function () { reject(tx.error || new Error('IndexedDB transaction failed')); };
      tx.onabort = function () { reject(tx.error || new Error('IndexedDB transaction aborted')); };
    });
  }

  async function put(rec, blob) {
    const db = await openDB();
    const tx = db.transaction([META, AUDIO], 'readwrite');
    tx.objectStore(META).put(rec);
    if (blob) tx.objectStore(AUDIO).put({ id: rec.id, blob: blob, mime: blob.type || rec.audioMime || '' });
    else tx.objectStore(AUDIO).delete(rec.id);
    await txDone(tx);
    return rec;
  }

  async function all() {
    const db = await openDB();
    const arr = await reqP(db.transaction(META).objectStore(META).getAll());
    return (arr || []).filter(function (r) { return r && r.id; })
      .sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); });
  }

  async function get(id) {
    const db = await openDB();
    const out = await reqP(db.transaction(META).objectStore(META).get(id));
    return out || null;
  }

  async function getAudio(id) {
    const db = await openDB();
    const out = await reqP(db.transaction(AUDIO).objectStore(AUDIO).get(id));
    return out && out.blob ? out.blob : null;
  }

  async function remove(id) {
    const db = await openDB();
    const tx = db.transaction([META, AUDIO], 'readwrite');
    tx.objectStore(META).delete(id);
    tx.objectStore(AUDIO).delete(id);
    await txDone(tx);
    return true;
  }

  function newId(prefix) {
    let tail = '';
    try {
      const a = new Uint32Array(2);
      global.crypto.getRandomValues(a);
      tail = a[0].toString(36).slice(-4) + a[1].toString(36).slice(-4);
    } catch (e) { tail = Math.random().toString(36).slice(2, 8); }
    return (prefix || 'rec') + '-' + Date.now().toString(36) + '-' + tail;
  }

  global.RecordStore = {
    DB_NAME: DB_NAME,
    open: openDB,
    put: put,
    all: all,
    get: get,
    getAudio: getAudio,
    remove: remove,
    newId: newId
  };
})(window);
