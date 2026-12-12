(() => {
  'use strict';

  const slug = 'galaxy_shark';
  const clientVersion = 'galaxy-shark-20261128-01';
  const officialOrigin = 'https://chameleonjp-lab.github.io';
  const endpoint = 'https://mlpnjgezrnhdxsxolyzj.supabase.co/rest/v1/rpc/';
  const publicKey = 'sb_publishable_drzcy0v97knU6FgjqSgBHw_0A9XPdFM';
  const nameKey = 'gs_ranking_name_v1';
  const resultPrefix = 'gs_ranking_result_v1:';
  const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
  const inFlight = new Map();
  const debug = /[?&]debug(=1|=true|&|$)/i.test(location.search);
  const canSubmit = !debug && (location.origin === officialOrigin || location.origin === 'https://chameleonjp.com') && typeof globalThis.crypto?.randomUUID === 'function';
  let counter;
  let counterAttempts = 0;

  function loadCounter() {
    if (counter) return counter;
    const path = '../chameleonjp_lab/play-start.js';
    const attempt = counterAttempts;
    const url = attempt === 0 ? path : path + '?galaxy-reopen=' + attempt;
    counter = import(url).catch(error => {
      counter = null;
      // Failed imports can stay cached for this document. The next
      // eligible attempt needs a fresh module URL.
      counterAttempts = attempt + 1;
      throw error;
    });
    return counter;
  }

  // Read-only discovery for the shared counter. Do not initialize empty databases,
  // mint IDs, or load networking code until there is evidence worth resuming.
  const JOURNAL='chameleonjp-lab-play-start-fallback-v1';
  const OUTBOX='chameleonjp-lab-play-start-batch-v2';
  const journalUuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const journalSlug=/^[a-z0-9][a-z0-9_-]{0,79}$/;

  function scan(factory,name,store,match) {
    return new Promise(resolve=>{
      let request;
      try { request=factory.open(name); } catch { resolve(false);return; }
      request.onupgradeneeded=()=>request.transaction.abort();
      request.onerror=request.onblocked=()=>resolve(false);
      request.onsuccess=()=>{
        const db=request.result;
        if(!db.objectStoreNames.contains(store)){db.close();resolve(false);return;}
        let tx, cursor, found=false;
        try {
          tx=db.transaction(store,'readonly');
          cursor=tx.objectStore(store).openCursor();
        } catch { db.close();resolve(false);return; }
        const finish=ok=>{db.close();resolve(ok);};
        tx.onabort=tx.onerror=()=>finish(false);
        tx.oncomplete=()=>finish(found);
        cursor.onsuccess=()=>{
          const row=cursor.result;
          if(!row)return;
          if(match(row.value)){found=true;return;}
          row.continue();
        };
      };
    });
  }

  async function hasPendingPlayStartJournal(host=globalThis) {
    let factory;
    try { factory=host.indexedDB; } catch { return false; }
    if(!factory)return false;
    let previouslyUsed=false;
    const journaled=await scan(factory,JOURNAL,'receipts',row=>{
      if(row?.id==='batch-used'&&row.used===true){previouslyUsed=true;return false;}
      return typeof row?.id==="string"&&journalUuid.test(row.id)&&typeof row.slug==='string'&&journalSlug.test(row.slug)
        &&typeof row.mode==='string'&&journalSlug.test(row.mode)&&Number.isSafeInteger(row.time)&&row.time>=0
        &&typeof row.batch==='boolean';
    });
    if(journaled)return true;
    if(!previouslyUsed)return false;
    return scan(factory,OUTBOX,'buckets',row=>Number.isSafeInteger(row?.total)&&Number.isSafeInteger(row.ack)
      &&row.total>row.ack&&!row.terminal);
  }

  let pendingStartProbe, sharedRecoveryTimer, sharedRetryAt = 0, sharedFailures = 0, sharedPendingProof = false;
  function armSharedRecovery() {
    if (typeof setTimeout !== 'function' || sharedRecoveryTimer !== undefined ||
        navigator.onLine === false || document.visibilityState === 'hidden') return;
    sharedRecoveryTimer = setTimeout(() => {
      sharedRecoveryTimer = undefined;
      restorePendingStarts();
    }, Math.max(0, Math.max(sharedRetryAt, retryAt) - Date.now()));
  }
  function resumeSharedCounter(provenPending) {
    sharedPendingProof ||= provenPending;
    void loadCounter().then(() => {
      sharedPendingProof = false;
      sharedRetryAt = sharedFailures = 0;
      if (sharedRecoveryTimer !== undefined) {
        clearTimeout(sharedRecoveryTimer);
        sharedRecoveryTimer = undefined;
      }
    }).catch(async () => {
      // A historic marker alone does not warrant repeat requests. Recheck
      // the stored journal before scheduling another network attempt.
      if (typeof setTimeout !== 'function') return;
      if (!sharedPendingProof) sharedPendingProof = !!await hasPendingPlayStartJournal().catch(() => false);
      if (!sharedPendingProof || counter) return;
      sharedRetryAt = Date.now() + Math.min(15 * 60_000, 60_000 * 2 ** sharedFailures);
      sharedFailures = Math.min(4, sharedFailures + 1);
      armSharedRecovery();
    });
  }
  function restorePendingStarts() {
    if (counter || navigator.onLine === false || document.visibilityState === 'hidden') return;
    if (Math.max(retryAt, sharedRetryAt) > Date.now()) {
      if (sharedPendingProof) armSharedRecovery();
      return;
    }
    if (sharedPendingProof) { resumeSharedCounter(true); return; }
    try {
      const priorUse = localStorage.getItem('chameleonjp-lab:play-start-batch-used:v2') === '1';
      let pending = false;
      // Keep the historical fast path. On a failed marker-only resume, no timer
      // is created unless a later discovery identifies a real pending receipt.
      for (let i = 0; !priorUse && !pending && i < localStorage.length; i++) {
        const key = localStorage.key(i);
        pending = key?.startsWith('chameleonjp-lab:play-start:v1:')
          || key?.startsWith('chameleonjp-lab:play-start-retained:v2:')
          || key?.startsWith('chameleonjp-lab:play-start-batch-ingress:v2:');
      }
      if (priorUse || pending) { resumeSharedCounter(pending); return; }
    } catch (_) { /* The durable journal may still be readable. */ }
    pendingStartProbe ??= hasPendingPlayStartJournal()
      .then(found => {
        if (!found || counter) return;
        sharedPendingProof = true;
        if (navigator.onLine === false || document.visibilityState === 'hidden') return;
        if (Math.max(retryAt, sharedRetryAt) > Date.now()) armSharedRecovery();
        else resumeSharedCounter(true);
      }).catch(() => {}).finally(() => { pendingStartProbe = undefined; });
  }

  const GALAXY_BATCH_CANDIDATE = false;
  const preBatchPrefix = 'chameleonjp-lab:pre-client-start:v2:galaxy_shark:';
  // Keep the exact legacy-owned start before attempting a dynamic import.
  // The ranking receipt is intentionally a separate, unchanged contract.
  const preStartPrefix = 'chameleonjp-lab:pre-client-start:v1:galaxy_shark:';
  const bufferedStarts = new Map();
  const backupWrites = new Map();
  const emptyBackup = Symbol('empty start backup');
  // This database contains only fixed start UUIDs/timestamps. No ranking data.
  function createStartBackup(host, slug, factory) {
    const databaseName = 'chameleonjp-lab:pre-client-start-backup:v1:' + slug;
    const storeName = 'receipts';
    let blockedOpen = false;
    const open = create => new Promise((resolve, reject) => {
      if (blockedOpen) { reject(Error('start backup blocked')); return; }
      const req = create ? factory.open(databaseName, 1) : factory.open(databaseName);
      let blocked = false;
      req.onblocked = () => { blocked = blockedOpen = true; reject(Error('start backup blocked')); };
      req.onerror = () => { if (blocked) blockedOpen = false; reject(req.error); };
      req.onupgradeneeded = () => {
        if (!create) { reject(emptyBackup); req.transaction.abort(); return; }
        if (!req.result.objectStoreNames.contains(storeName)) req.result.createObjectStore(storeName);
      };
      req.onsuccess = () => {
        if (blocked) { blockedOpen = false; req.result.close(); }
        else resolve(req.result);
      };
    });
    async function transact(mode, apply, create = false) {
      const db = await open(create);
      try {
        return await new Promise((resolve, reject) => {
          const tx = db.transaction(storeName, mode);
          const store = tx.objectStore(storeName);
          let value;
          tx.onabort = () => reject(tx.error ?? Error('start backup aborted'));
          tx.oncomplete = () => resolve(value);
          apply(store, v => { value = v; });
        });
      } finally { db.close(); }
    }
    return {
      put(key, raw) {
        return transact('readwrite', store => {
          const req = store.get(key);
          // A duplicate or raced request never overwrites the original value.
          req.onsuccess = () => {
            if (req.result === undefined) store.add(raw, key);
            else if (req.result !== raw) store.transaction.abort();
          };
        }, true);
      },
      list(prefix) {
        return transact('readonly', (store, result) => {
          const rows = [];
          const req = store.openCursor(host.IDBKeyRange.bound(prefix, prefix + '\uffff'));
          req.onsuccess = () => {
            const c = req.result;
            if (!c) { result(rows); return; }
            rows.push({key:c.key, raw:c.value});
            c.continue();
          };
        }).catch(error => { if (error === emptyBackup) return []; throw error; });
      },
      removeIfEqual(key, raw) {
        return transact('readwrite', store => {
          const req = store.get(key);
          req.onsuccess = () => { if (req.result === raw) store.delete(key); };
        });
      },
    };
  }

  let backup;
  function getStartBackup() {
    if (backup) return backup;
    // A throwing accessor is not evidence that the backup is absent. Try it
    // again on the next lifecycle signal or queued retry, not just at boot.
    const factory = globalThis.indexedDB;
    if (factory) backup = createStartBackup(globalThis, slug, factory);
    return backup;
  }
  let handingOff, dirty = false;
  let retryTimer, retryAt = 0, retryFailures = 0, knownPendingStart = false;
  let unknownRechecks = 0;
  const maxUnknownRechecks = 2;
  function armStartRetry() {
    if (typeof setTimeout !== 'function' || retryTimer !== undefined ||
        navigator.onLine === false || document.visibilityState === 'hidden') return;
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      void handOffStarts();
    }, Math.max(0, retryAt - Date.now()));
  }
  function deferStartHandoff(progressed = false) {
    if (typeof setTimeout !== 'function') return;
    if (progressed) retryFailures = 0;
    retryAt = Date.now() + Math.min(15 * 60_000, 60_000 * 2 ** retryFailures);
    retryFailures = Math.min(4, retryFailures + 1);
    armStartRetry();
  }
  function resetStartRetry() {
    retryAt = retryFailures = 0;
    if (retryTimer !== undefined) {
      clearTimeout(retryTimer);
      retryTimer = undefined;
    }
  }

  function saveBufferedStarts() {
    for (const [key, raw] of bufferedStarts) {
      try {
        if (localStorage.getItem(key) === null) localStorage.setItem(key, raw);
        if (localStorage.getItem(key) === raw) bufferedStarts.delete(key);
      } catch { /* Keep the same receipt in this tab if storage is unavailable. */ }
      if (bufferedStarts.has(key) && !backupWrites.has(key)) {
        let current;
        try { current = getStartBackup(); } catch { /* Keep the original receipt buffered. */ }
        if (!current) continue;
        const writing = current.put(key, raw).then(() => {
          if (bufferedStarts.get(key) === raw) bufferedStarts.delete(key);
        }).catch(() => {}).finally(() => backupWrites.delete(key));
        backupWrites.set(key, writing);
      }
    }
  }
  async function queuedStarts() {
    await Promise.all([...backupWrites.values()]);
    const queue = new Map(bufferedStarts);
    const conflicts = new Set();
    function remember(key, raw) {
      if (conflicts.has(key)) return;
      if (!queue.has(key)) queue.set(key, raw);
      else if (queue.get(key) !== raw) {
        conflicts.add(key);
        queue.delete(key);
      }
    }
    function unreadable() {
      knownPendingStart ||= [...queue].some(([key, raw]) => {
        try {
          const row = JSON.parse(raw);
          return row?.slug === slug && journalUuid.test(row.id) &&
            Number.isSafeInteger(row.startedAt) && row.startedAt >= 0 &&
            (key === preStartPrefix + row.id ||
             (key === preBatchPrefix + row.id && row.mode === 'default'));
        } catch { return false; }
      });
      return null;
    }
    let storage;
    try { storage = globalThis.localStorage; } catch { /* IDB-only environment. */ }
    if (storage) {
      try {
        for (let i = 0; i < storage.length; i++) {
          const key = storage.key(i);
          if (!key?.startsWith(preStartPrefix) && !key?.startsWith(preBatchPrefix)) continue;
          remember(key, storage.getItem(key));
        }
      } catch { return unreadable(); } // An incomplete enumeration can hide the alternate route.
    }
    try {
      const current = getStartBackup();
      if (current) {
        for (const {key, raw} of await current.list('chameleonjp-lab:pre-client-start:v')) {
          if (key?.startsWith(preStartPrefix) || key?.startsWith(preBatchPrefix)) remember(key, raw);
        }
      }
    } catch {
      // A denied factory or unreadable journal can hide the alternate route.
      return unreadable();
    }
    return [...queue].flatMap(([key, raw]) => {
      try {
        const row = JSON.parse(raw);
        const batch = key === preBatchPrefix + row?.id;
        if (!row || row.slug !== slug || !journalUuid.test(row.id) ||
          !Number.isSafeInteger(row.startedAt) || row.startedAt < 0 ||
          (batch ? row.mode !== 'default' : key !== preStartPrefix + row.id)) return [];
        const other = (batch ? preStartPrefix : preBatchPrefix) + row.id;
        if (queue.has(other) || conflicts.has(other)) return [];
        return [{key, raw, row, batch}];
      } catch { return []; }
    });
  }
  function handOffStarts() {
    if (!canSubmit) return;
    saveBufferedStarts();
    if (handingOff) { dirty = true; return handingOff; }
    if (navigator.onLine === false || document.visibilityState === 'hidden') return;
    if (retryAt > Date.now()) { armStartRetry(); return; }
    if (retryTimer !== undefined) {
      clearTimeout(retryTimer);
      retryTimer = undefined;
    }
    handingOff = (async () => {
      do {
        dirty = false;
        const queued = await queuedStarts();
        if (navigator.onLine === false || document.visibilityState === 'hidden') break;
        if (queued === null) {
          // On a clean reload, unreadable storage is not proof of an empty queue.
          // Give that ambiguity a bounded local retry without importing or sending.
          if (knownPendingStart) deferStartHandoff();
          else if (unknownRechecks < maxUnknownRechecks) {
            unknownRechecks += 1;
            deferStartHandoff();
          }
          break;
        }
        unknownRechecks = 0;
        knownPendingStart = queued.length > 0;
        if (!knownPendingStart) { resetStartRetry(); break; }
        let recordPlayStart;
        try { ({recordPlayStart} = await loadCounter()); }
        catch { deferStartHandoff(); break; }
        if (recordPlayStart?.batchOnlyProtocol !== 1 || typeof recordPlayStart.durable !== 'function') {
          counter = null;
          counterAttempts += 1;
          deferStartHandoff();
          break;
        }
        let deferred = false, progressed = false;
        for (const {key, raw, row, batch} of queued) {
          try {
            const accepted = await recordPlayStart.durable(slug, batch
              ? {id:row.id, startedAt:row.startedAt, mode:row.mode, requireBatch:true}
              : {id:row.id, startedAt:row.startedAt, legacyOwned:true});
            if (accepted !== true) { deferred = true; continue; }
            progressed = true;
            if (bufferedStarts.get(key) === raw) bufferedStarts.delete(key);
            if (backup) await backup.removeIfEqual(key, raw).catch(() => {});
            if (localStorage.getItem(key) === raw) localStorage.removeItem(key);
          } catch { deferred = true; /* Keep this receipt and try independent ones. */ }
        }
        if (deferred) { deferStartHandoff(progressed); break; }
        knownPendingStart = false;
        resetStartRetry();
      } while (dirty);
    })().catch(() => {}).finally(() => { handingOff = undefined; });
    return handingOff;
  }

  function cleanName(value) {
    const text = value.replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069]/gu, '');
    return Array.from(text.trim()).slice(0, 20).join('').trimEnd();
  }

  function saveName(value) {
    const name = cleanName(value);
    try {
      if (name) localStorage.setItem(nameKey, name);
      else localStorage.removeItem(nameKey);
    } catch {}
    return name;
  }

  function savedName() {
    try { return cleanName(localStorage.getItem(nameKey) || ''); } catch { return ''; }
  }

  async function rpc(route, body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(endpoint + route, {
        method: 'POST',
        headers: { apikey: publicKey, 'content-type': 'application/json' },
        credentials: 'omit',
        redirect: 'error',
        signal: controller.signal,
        body: JSON.stringify({ p_game_slug: slug, ...body }),
      });
      if (!response.ok) throw new Error('Ranking request failed');
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async function register(run) {
    const start = await rpc('start_game_play_v1', {
      p_start_id: run.id, p_display_name: run.name, p_client_version: run.version,
    });
    if (start?.accepted !== true || start.start_id !== run.id || start.game_slug !== slug
      || start.display_name !== run.name || start.client_version !== run.version || !uuid.test(start.play_id)) {
      throw new Error('Named start was not accepted');
    }
    return start.play_id;
  }

  function begin(name) {
    if (!canSubmit) return null;
    const id = crypto.randomUUID();
    const receipt = {id, slug, startedAt:Date.now()};
    if (GALAXY_BATCH_CANDIDATE) receipt.mode = 'default';
    bufferedStarts.set((GALAXY_BATCH_CANDIDATE ? preBatchPrefix : preStartPrefix) + id, JSON.stringify(receipt));
    void handOffStarts();
    const run = { id: crypto.randomUUID(), name, version: clientVersion, createdAt: Date.now() };
    if (name) run.start = register(run).catch(() => null);
    return run;
  }

  async function upload(result, start) {
    const playId = (await start) || await register(result);
    const fields = { p_play_id: playId, p_display_name: result.name, p_client_version: result.version, p_score: result.score };
    const finish = await rpc('finish_game_play_v1', {
      ...fields, p_result_type: result.type, p_reached_wave: result.phase,
    });
    if (finish?.accepted !== true || finish.play_id !== playId || finish.game_slug !== slug
      || finish.result_type !== result.type || finish.reached_wave !== result.phase || finish.score !== result.score) {
      throw new Error('Result was not accepted');
    }
    const rows = await rpc('submit_score_idempotent_v1', { ...fields, p_submission_id: result.id });
    const receipt = rows?.[0];
    if (!Array.isArray(rows) || rows.length !== 1 || receipt?.accepted !== true
      || receipt.result_submission_id !== result.id || receipt.result_play_id !== playId) {
      throw new Error('Score was not accepted');
    }
    try { localStorage.removeItem(resultPrefix + result.id); } catch {}
  }

  function send(result, start) {
    if (!inFlight.has(result.id)) {
      inFlight.set(result.id, upload(result, start).finally(() => inFlight.delete(result.id)));
    }
    return inFlight.get(result.id);
  }

  function validResult(result) {
    return !!result && uuid.test(result.id) && typeof result.name === 'string' && result.name !== ''
      && cleanName(result.name) === result.name && result.version === clientVersion
      && Number.isFinite(result.createdAt)
      && (result.type === 'clear' || result.type === 'game_over')
      && Number.isInteger(result.phase) && result.phase >= 1 && result.phase <= 5
      && Number.isInteger(result.score) && result.score >= 0 && result.score <= 2147483647;
  }

  function finish(run, type, phase, score) {
    const { id, name, version } = run;
    const result = { id, name, version, createdAt: Date.now(), type, phase, score };
    if (!validResult(result)) return () => Promise.reject(new Error('Invalid ranking result'));
    try { localStorage.setItem(resultPrefix + result.id, JSON.stringify(result)); } catch {}
    return () => send(result, run.start);
  }

  async function recover() {
    if (!canSubmit) return;
    let keys;
    try { keys = Object.keys(localStorage).filter(key => key.startsWith(resultPrefix)); } catch { return; }
    for (const key of keys) {
      let result;
      try { result = JSON.parse(localStorage.getItem(key)); } catch {}
      if (!validResult(result) || key !== resultPrefix + result.id || Date.now() - result.createdAt > 7 * 86400000) {
        try { localStorage.removeItem(key); } catch {}
        continue;
      }
      try { await send(result); } catch { break; }
    }
  }

  async function top30() {
    const rows = await rpc('lab_ranking_page_v1', { p_tab: 'best', p_offset: 0, p_limit: 30 });
    if (!Array.isArray(rows) || rows.length > 30 || rows.some(row =>
      !Number.isSafeInteger(row?.rank_no) || row.rank_no < 1 || typeof row.display_name !== 'string'
        || !Number.isSafeInteger(row.best_score) || row.best_score < 0)) {
      throw new Error('Invalid ranking rows');
    }
    return rows;
  }

  async function playCount() {
    const rows = await rpc('get_game_play_stats');
    const count = rows?.[0]?.total_play_count;
    if (!Array.isArray(rows) || rows.length !== 1 || !Number.isSafeInteger(count) || count < 0) {
      throw new Error('Invalid play count');
    }
    return count;
  }

  if (canSubmit) {
    restorePendingStarts();
    void handOffStarts();
    window.addEventListener('online', () => { restorePendingStarts(); void handOffStarts(); void recover(); });
    window.addEventListener('pageshow', () => { void handOffStarts(); });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') { restorePendingStarts(); void handOffStarts(); }
    });
    void recover();
  }
  window.GalaxyRanking = { begin, finish, cleanName, savedName, saveName, top30, playCount };
})();
