{
const K = 'trainlog-v1';
/* Set by the hosted (home screen app) build, which signs in with its own account instead of Claude. */
const HOSTED = !!window.TRAINLOG_HOSTED;
const $ = s => document.querySelector(s);
const app = $('#app');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => fmtD(new Date());
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const f1 = x => (Math.round(x * 10) / 10).toString();

let S = { profile: null, meta: {}, draft: null, sessions: {}, custom: {}, acts: {} };
let pick = { ids: [], q: '', m: '', readiness: 'ok', deload: null, order: true, day: null, zone: null };
let col = null, ready = false;
let syncMode = 'wait', booted = false;
const dirty = new Set();
const queue = {};

/* ---------- storage: local cache + private cloud document store ---------- */
try { const raw = localStorage.getItem(K); if (raw) S = Object.assign(S, JSON.parse(raw)); } catch (e) { }
S.acts = S.acts || {};
/* Does this browser keep data for the page at all? (Some phone browsers block or wipe storage in embedded pages.) */
let storeOK = false;
try { localStorage.setItem(K + '-t', '1'); storeOK = localStorage.getItem(K + '-t') === '1'; localStorage.removeItem(K + '-t'); } catch (e) { }
/* Changes not yet in the cloud survive a reload, so they upload once the account is reachable instead of being dropped. */
try { for (const id of JSON.parse(localStorage.getItem(K + '-dirty') || '[]')) dirty.add(id); } catch (e) { }
const saveDirty = () => { try { localStorage.setItem(K + '-dirty', JSON.stringify([...dirty])); } catch (e) { } };
const saveLocal = () => { try { localStorage.setItem(K, JSON.stringify(S)); } catch (e) { } saveDirty(); };

function docOf(id) {
  if (id === 'profile') return S.profile;
  if (id === 'meta') return S.meta;
  if (id === 'draft') return S.draft;
  if (id.startsWith('s_')) return S.sessions[id.slice(2)];
  if (id.startsWith('x_')) return S.custom[id.slice(2)];
  if (id.startsWith('a_')) return S.acts[id.slice(2)];
}
function setLocal(id, v) {
  if (id === 'profile') S.profile = v;
  else if (id === 'meta') S.meta = v || {};
  else if (id === 'draft') S.draft = v;
  else if (id.startsWith('s_')) { if (v) S.sessions[id.slice(2)] = v; else delete S.sessions[id.slice(2)]; }
  else if (id.startsWith('x_')) { if (v) S.custom[id.slice(2)] = v; else delete S.custom[id.slice(2)]; }
  else if (id.startsWith('a_')) { if (v) S.acts[id.slice(2)] = v; else delete S.acts[id.slice(2)]; }
}
function push(id) {
  if (!col) { dirty.add(id); saveDirty(); return; }
  queue[id] = (queue[id] || Promise.resolve()).then(() => {
    const v = docOf(id);
    return v ? col.doc(id).set(JSON.parse(JSON.stringify(v))) : col.doc(id).delete();
  }).then(() => { if (dirty.delete(id)) saveDirty(); }).catch(e => {
    if (e && e.code === 'quota_exceeded') toast('Cloud storage is full. Your data is still saved on this device.');
    dirty.add(id); saveDirty();
  });
}
function put(id, v) { setLocal(id, v); saveLocal(); push(id); }
let draftTimer;
function saveDraft() { saveLocal(); clearTimeout(draftTimer); draftTimer = setTimeout(() => push('draft'), 1200); }

function allDocIds() {
  const ids = [];
  if (S.profile) ids.push('profile');
  if (S.meta && Object.keys(S.meta).length) ids.push('meta');
  if (S.draft) ids.push('draft');
  for (const k in S.sessions) ids.push('s_' + k);
  for (const k in S.custom) ids.push('x_' + k);
  for (const k in S.acts) ids.push('a_' + k);
  return ids;
}

function fromDocs(docs) {
  const n = { profile: null, meta: {}, draft: null, sessions: {}, custom: {}, acts: {} };
  for (const d of docs) {
    const v = JSON.parse(JSON.stringify(d.data()));
    if (d.id === 'profile') n.profile = v;
    else if (d.id === 'meta') n.meta = v;
    else if (d.id === 'draft') n.draft = v;
    else if (d.id.startsWith('s_')) n.sessions[d.id.slice(2)] = v;
    else if (d.id.startsWith('x_')) n.custom[d.id.slice(2)] = v;
    else if (d.id.startsWith('a_')) n.acts[d.id.slice(2)] = v;
  }
  return n;
}

(async () => {
  try {
    const use = window.claude && window.claude.use;
    if (!use) return setSync('local');
    const [db, user] = await Promise.all([use('db'), use('user')]);
    const id = user && await user.id();
    if (!db || !id) return setSync('local');
    const c = db.collection('data/users/' + id);
    let first = true;
    const timer = setTimeout(() => setSync('slow'), 10000);
    c.onSnapshot(snap => {
      if (snap.metadata.fromCache && first) return;
      clearTimeout(timer);
      if (first) {
        first = false;
        col = c;
        const remote = fromDocs(snap.docs);
        if (snap.empty) {
          /* Cloud is empty: upload what this device already has. */
          for (const k of allDocIds()) push(k);
        } else {
          const local = S;
          S = remote;
          /* Keep edits made on this device before the cloud answered. */
          for (const k of dirty) { const was = S; S = local; const v = docOf(k); S = was; setLocal(k, v); }
          const pending = [...dirty]; dirty.clear(); pending.forEach(push);
        }
        saveLocal();
        setSync('cloud');
        const up = benchTxt(syncBench());
        render();
        if (up) toast(up.trim());
        pullHealth();
        if (HOSTED) loadHkToken();
        return;
      }
      if (snap.metadata.hasPendingWrites) return;
      const next = fromDocs(snap.docs);
      if (JSON.stringify(next) === JSON.stringify(S)) return;
      const typing = document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
      S = next; saveLocal();
      if (!typing) render();
    }, () => { clearTimeout(timer); setSync('local'); });
  } catch (e) { setSync('local'); }
})();

function setSync(s) {
  const was = syncMode; syncMode = s;
  const el = $('#sync');
  if (el) el.textContent = s === 'cloud' ? 'Saved to your account' : s === 'slow' ? 'Saved on this device, account not reachable yet' : HOSTED ? 'Not signed in: saved on this device only' : storeOK ? 'Saved in this browser only' : 'Not saved: this browser blocks storage';
  const typing = document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
  if (was !== s && (s === 'local' || was === 'local') && booted && !typing && /^(home|profile)$/.test(view())) keep(render);
}
/* Shown when the page can't reach the account (signed out, or a browser without Claude sign-in). */
/* Dumbbell weights used to be planned per dumbbell; they are now the total of both. Ask once how past logs were entered. */
const DB_TOTAL_FROM = '2026-12-22';  /* logs dated after this were entered as totals */
function dbLogged() {
  let n = 0;
  for (const s of Object.values(S.sessions)) if (s.date <= DB_TOTAL_FROM) for (const e of s.entries || []) if (dbPair(exById(e.exId)) && e.sets.some(x => x.w > 0)) n++;
  for (const c of Object.values(S.custom)) if (c.base && c.base.w > 0 && c.base.date <= DB_TOTAL_FROM && dbPair(exById(c.id))) n++;
  return n;
}
function dbBanner() {
  if ((S.meta && S.meta.dbUnit) || !dbLogged()) return '';
  return `<section class="band warn"><h3>Dumbbell weights are now the total of both dumbbells</h3>
    <p>So two 20 kg dumbbells is 40 kg. You have dumbbell exercises logged from before. How did you enter them?</p>
    <div class="row"><button data-act="db-per">Weight of one dumbbell: double them</button><button class="ghost" data-act="db-total">Already the total: keep them</button></div></section>`;
}
function dbConvert() {
  const dbl = sets => sets.map(x => ({ ...x, w: x.w > 0 ? +(x.w * 2).toFixed(2) : x.w }));
  for (const s of Object.values(S.sessions)) {
    if (s.date > DB_TOTAL_FROM || !(s.entries || []).some(e => dbPair(exById(e.exId)))) continue;
    put('s_' + s.id, { ...s, entries: s.entries.map(e => dbPair(exById(e.exId)) ? { ...e, sets: dbl(e.sets) } : e) });
  }
  for (const c of Object.values(S.custom)) {
    const b = typedBase(c.base);
    if (b && b.w > 0 && b.date <= DB_TOTAL_FROM && dbPair(exById(c.id))) put('x_' + c.id, { ...c, base: { ...b, w: b.w * 2, e1: b.e1 * 2 } });
  }
  if (S.draft) { S.draft.entries.forEach(e => { if (dbPair(exById(e.exId))) { e.sets = e.sets.map(x => ({ ...x, w: +x.w > 0 ? +(+x.w * 2).toFixed(2) : x.w })); if (e.sug && e.sug.weight > 0) e.sug.weight *= 2; } }); put('draft', S.draft); }
}
function storageBanner() {
  if (syncMode !== 'local') return '';
  if (HOSTED) return `<section class="band warn"><h3>Sign in to keep your data safe</h3>
    <p>You are not signed in, so everything stays only on this device. Sign in to save it to your account and see it on all your devices. What you entered here is uploaded once you sign in.</p>
    <div class="row"><button data-act="signin">Sign in or create account</button></div></section>`;
  return `<section class="band warn"><h3>${storeOK ? 'Only saved in this browser' : 'Your data is not being saved'}</h3>
    <p>${storeOK
      ? 'You are not signed in to Claude here, so nothing reaches your account. Phone browsers often wipe data from embedded pages like this one, which is why a profile can disappear.'
      : 'This browser blocks storage for this page and you are not signed in to Claude, so everything is lost when the page closes.'}
    To keep everything safe and the same on all your devices, open the app in the Claude app or sign in at claude.ai in this browser, then reload.</p>
    <div class="row"><button class="ghost" data-act="copy">Copy backup</button></div>
    <textarea id="bk-out" rows="3" hidden aria-label="Backup text"></textarea>
    <p class="muted small">After you sign in, what you entered here is uploaded to your account automatically${storeOK ? '' : ', as long as you stay on this page'}.</p></section>`;
}

/* ---------- data helpers ---------- */
const sessArr = () => Object.values(S.sessions).sort((a, b) => b.date.localeCompare(a.date) || (b.savedAt || 0) - (a.savedAt || 0));
/* Other training (sport, cardio): kept apart from lifting sessions, merged in only for recovery and the body map. */
const actArr = () => Object.values(S.acts || {}).sort((a, b) => b.date.localeCompare(a.date) || (b.savedAt || 0) - (a.savedAt || 0));
const loadSessions = () => [...Object.values(S.sessions), ...activitySessions(actArr())];
const exAny = id => actEx(id) || exById(id);
function addActs(list) {
  let n = 0;
  for (const a of list) {
    if (actArr().some(x => x.date === a.date && x.sport === a.sport && Math.abs(x.min - a.min) <= 1)) continue;
    const id = uid();
    put('a_' + id, { id, date: a.date, sport: a.sport, min: a.min, effort: a.effort, kcal: a.kcal || 0, source: a.source || 'manual', raw: a.raw || '', savedAt: Date.now() });
    n++;
  }
  return n;
}
/* Apple Health import. Health logs every walk and commute as a workout and often has no sport type (Zepp sends "Other"),
   so imports go to a short list on Today where you keep or dismiss each one and pick the sport. Short or light ones are ignored. */
/* Imports whose type says nothing about the sport (Zepp's "Other", Strava's "Workout"). */
const untyped = raw => !HK_SPORT[raw] && !(SPORTS[raw] && raw !== 'other');
const hkEff = it => it.effSet ? it.effort : effortGuess(it);
const hkInbox = () => (S.meta && S.meta.hkInbox) || [];
const hkCfg = () => ({ ...HK_FILTER, ...((S.meta && S.meta.hkCfg) || {}) });
/* Effort guess: average heart rate as a share of max heart rate (220 minus age from your profile, 190 if no age is set).
   Falls back to energy per minute when there is no heart rate. You can always change it before keeping the workout. */
function effortGuess(a) {
  if (a.hr > 0) {
    const age = S.profile && S.profile.age;
    const p = a.hr / (age > 0 ? 220 - age : 190);
    return p < 0.6 ? 2 : p < 0.7 ? 3 : p < 0.8 ? 4 : 5;
  }
  return a.effort || effortFromKcal(a.kcal, a.min);
}
function importHealthText(text, quiet) {
  const r = parseHealth(text);
  return importActs(r.acts, r.skipped, quiet);
}
/* Put new workouts (from Health or Strava) on the list to check. Returns how many were added. */
function importActs(acts, skipped, quiet) {
  const f = healthFilter(acts, hkCfg());
  const seen = (S.meta && S.meta.hkSeen) || {};
  const inbox = [...hkInbox()];
  let added = 0, dup = 0;
  for (const a of f.keep) {
    const key = a.key || healthKey(a);
    if (seen[key] || inbox.some(x => x.key === key) || actArr().some(x => x.source === a.source && x.date === a.date && Math.abs(x.min - a.min) <= 1)) { dup++; continue; }
    const guess = untyped(a.raw) ? (S.meta && S.meta.hkLast) || 'other' : HK_SPORT[a.raw] || a.raw;
    inbox.push({ key, date: a.date, time: a.time, raw: a.raw, name: a.name || '', min: a.min, kcal: a.kcal, hr: a.hr || 0, sport: guess, effort: effortGuess(a), source: a.source || 'health' });
    added++;
  }
  if (added) put('meta', { ...S.meta, hkInbox: inbox });
  const ign = f.short.length + f.light.length;
  if (!quiet || added) toast(acts.length || skipped.length
    ? `${added ? `${added} workout${added === 1 ? '' : 's'} to check on Today.` : 'No new workouts.'}${ign ? ` ${ign} short or light one${ign === 1 ? '' : 's'} (walks, commutes) ignored.` : ''}${skipped.length ? ` ${skipped.length} strength workout${skipped.length > 1 ? 's' : ''} skipped (log lifting here).` : ''}${dup && !added ? ' The rest were already checked.' : ''}`
    : 'No workouts found.');
  return added;
}
/* Strava activities as returned by the hosted app's server function. */
function importStrava(list, quiet) {
  const acts = [], skipped = [];
  for (const x of list || []) {
    const raw = String(x.type || '').toLowerCase().replace(/[^a-z]/g, '');
    if (HK_SKIP.includes(raw)) { skipped.push(raw); continue; }
    const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(x.start || '');
    if (!m || !(x.min > 0)) continue;
    acts.push({ key: 'strava-' + x.id, date: m[1], time: m[2], raw, name: x.name, min: x.min, kcal: x.kcal || 0, hr: x.hr || 0, effort: effortFromKcal(x.kcal, x.min), source: 'strava' }); /* replaced by effortGuess when there is a heart rate */
  }
  return importActs(acts, skipped, quiet);
}
/* Keep or dismiss an import; remember it either way so the next run does not bring it back. */
function hkResolve(key, keepIt) {
  const it = hkInbox().find(x => x.key === key);
  if (!it) return;
  const seen = {};
  for (const [k, d] of Object.entries((S.meta && S.meta.hkSeen) || {})) if (daysBetween(d, today()) <= 30) seen[k] = d;
  seen[key] = it.date;
  const meta = { ...S.meta, hkInbox: hkInbox().filter(x => x.key !== key), hkSeen: seen };
  if (keepIt && untyped(it.raw)) {
    meta.hkLast = it.sport;
    meta.hkInbox = meta.hkInbox.map(x => untyped(x.raw) && x.sport === 'other' ? { ...x, sport: it.sport } : x);
  }
  put('meta', meta);
  if (keepIt) {
    const id = uid();
    put('a_' + id, { id, date: it.date, sport: it.sport, min: it.min, effort: hkEff(it), kcal: it.kcal || 0, source: it.source || 'health', raw: it.raw, savedAt: Date.now() });
  }
}
function hkReviewHtml() {
  const list = hkInbox();
  if (!list.length) return '';
  const sel = it => `<select class="asport" data-hk="${esc(it.key)}" aria-label="Sport">${Object.entries(SPORTS).map(([k, x]) => `<option value="${k}"${k === it.sport ? ' selected' : ''}>${esc(x.label)}</option>`).join('')}</select>`;
  return `<div class="band hkrev"><h3>New workouts: ${list.length} to check</h3>
    <p class="muted small">Keep real workouts and pick the sport. Dismiss anything that was just moving around.</p>
    <ul class="acts">${list.map(it => `<li><span>${sel(it)} ${esc(it.min)} min${it.kcal ? ` · ${esc(it.kcal)} kcal` : ''} · ${esc(ago(it.date))}${it.time ? ' ' + esc(it.time) : ''}${it.hr ? ` · ♥ ${esc(it.hr)}` : ''}${it.name ? `<br><span class="muted small">${esc(it.source === 'strava' ? 'Strava' : 'Health')}: ${esc(it.name)}</span>` : ''}</span>
      <span class="aeff" role="group" aria-label="Effort">${[1, 2, 3, 4, 5].map(n => `<button class="${hkEff(it) === n ? 'on' : ''}" data-act="hk-eff" data-k="${esc(it.key)}" data-n="${n}" aria-label="Effort ${n}">${n}</button>`).join('')}</span>
      <span class="hkb"><button class="sm" data-act="hk-keep" data-k="${esc(it.key)}">Keep</button><button class="sm ghost" data-act="hk-drop" data-k="${esc(it.key)}">Dismiss</button></span></li>`).join('')}</ul></div>`;
}
/* Hosted app: the Shortcut sends workouts to your account in the background; pick them up when the app opens. */
let stravaOn = null, stravaBusy = false;
function syncStrava(force) {
  if (!window.trainlogAccount || !trainlogAccount.strava || syncMode !== 'cloud' || stravaBusy) return;
  let last = 0; try { last = +localStorage.getItem(K + '-strava-t') || 0; } catch (e) { }
  if (!force && Date.now() - last < 10 * 60000) {
    if (stravaOn === null) trainlogAccount.strava('status').then(r => { stravaOn = !!r.connected; if (booted && view() === 'home') keep(render); }, () => { });
    return;
  }
  stravaBusy = true;
  trainlogAccount.strava('sync').then(r => {
    stravaBusy = false;
    try { localStorage.setItem(K + '-strava-t', String(Date.now())); } catch (e) { }
    const was = stravaOn; stravaOn = !!r.connected;
    const n = stravaOn ? importStrava(r.acts, !force) : 0;
    if (r.error) toast(r.error);
    if ((n || was !== stravaOn || force) && booted && view() === 'home') keep(render);
  }, e => { stravaBusy = false; if (force) toast('Could not reach Strava: ' + (e && e.message || 'try again')); });
}
function pullHealth() {
  syncStrava(false);
  if (!window.trainlogAccount || !trainlogAccount.healthInbox || syncMode !== 'cloud') return;
  trainlogAccount.healthInbox().then(texts => {
    let n = 0;
    for (const t of texts) n += importHealthText(t, true);
    if (n && booted && view() === 'home') keep(render);
  }, () => { });
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') pullHealth(); });
function checkHashImport() {
  const h = location.hash.slice(1);
  if (!/^hk-/i.test(h)) return false;
  importHealthText(h.slice(3));
  location.replace('#home');
  return true;
}
function exById(id) {
  const c = S.custom[id];
  const b = LIB.find(x => x.id === id);
  if (c && b) return { ...b, ...c, builtin: true };
  return c || b || null;
}
function allEx(includeHidden) {
  const out = LIB.map(b => exById(b.id));
  for (const k in S.custom) if (!LIB.some(b => b.id === k)) out.push(S.custom[k]);
  return out.filter(x => x && (includeHidden || !x.hidden)).sort((a, b) => a.name.localeCompare(b.name));
}
function makeBase(ex, w, rr, date) {
  if (ex.equip === 'bodyweight') {
    if (!(rr > 0)) return null;
    const add = w > 0 ? w : 0, bwkg = +P().bw || 0;
    /* With added weight, store the equivalent bodyweight-only max reps (same estimated max of body + added load). */
    const eq = add && bwkg ? Math.max(rr, Math.round((bwkg + add) / bwkg * (30 + rr) - 30)) : rr;
    return { maxReps: eq, date, ...(add ? { w: add, r: rr } : {}) };
  }
  if (!(w > 0) || !(rr > 0)) return null;
  return { w, r: rr, e1: rr === 1 ? w : w * (1 + rr / 30), date };
}
function setBase(id, w, rr) {
  const ex = exById(id); if (!ex) return false;
  w = parseFloat(String(w ?? '').replace(',', '.')); rr = parseInt(rr, 10);
  if (ex.equip !== 'bodyweight' && rr > 20) return false;
  const base = makeBase(ex, w, rr, today());
  if (!base) return false;
  put('x_' + id, { ...(S.custom[id] || { id }), base: { ...base, at: Date.now() } });
  return true;
}
/* The number you typed in yourself; a benchmark raised by a log keeps it in `typed`. */
const typedBase = b => b && b.auto ? b.typed || null : b || null;
/*
 * Raise benchmark lifts from logged sets: a heavier weight replaces the benchmark, the same weight with more reps
 * raises its reps. Always worked out from the typed number plus the sessions saved after it, so correcting or deleting
 * a session also corrects the benchmark, and a number you lower by hand stays until you log something better.
 * Returns the raised benchmarks as text.
 */
function syncBench() {
  const up = [];
  const dbOpen = !(S.meta && S.meta.dbUnit) && dbLogged() > 0;
  for (const id of benchIds(P())) {
    const ex = exById(id), old = ex.base, bw = ex.equip === 'bodyweight';
    if (dbOpen && dbPair(ex)) continue;  /* per dumbbell or total? Not comparable until the question on Today is answered. */
    const typed = typedBase(old);
    const since = typed ? typed.at || parseD(typed.date).getTime() : 0;
    const start = typed ? { w: +typed.w || 0, r: bw && !typed.w ? typed.maxReps : typed.r } : { w: 0, r: 0 };
    let best = start;
    for (const s of Object.values(S.sessions)) {
      if ((s.savedAt || parseD(s.date).getTime()) <= since) continue;
      for (const e of s.entries || []) if (e.exId === id) for (const x of e.sets) {
        const w = +x.w || 0;
        if (x.r > 0 && (bw || w > 0) && (w > best.w || (w === best.w && x.r > best.r))) best = { w, r: x.r, date: s.date };
      }
    }
    let base = typed;
    if (best !== start) {
      base = { ...makeBase(ex, best.w, best.r, typed && typed.date > best.date ? typed.date : best.date), auto: true, typed, log: best.date };
      /* A heavier set with fewer reps can work out to a lower estimated max; beating your benchmark never lowers it.
         A single is your real max, so it does replace the estimate. */
      if (best.r > 1 && typed && typed.e1 > base.e1) base.e1 = typed.e1;
      if (typed && typed.maxReps > base.maxReps) base.maxReps = typed.maxReps;
    }
    const key = b => b ? [!!b.auto, b.w || 0, b.r || 0, b.e1 || 0, b.maxReps || 0, b.date, b.log || ''].join() : '';
    if (key(base) === key(old)) continue;
    const ow = old ? +old.w || 0 : 0, or = old ? (bw && !old.w ? old.maxReps : old.r) : 0;
    const { base: _, ...rest } = S.custom[id] || { id };
    put('x_' + id, base ? { ...rest, base } : rest);
    if (best.w > ow || (best.w === ow && best.r > or)) up.push(`${ex.name} ${fmtSet(best.w, best.r, bw)}`);
  }
  return up;
}
const benchTxt = up => up.length ? ` Benchmark updated: ${up.join(', ')}.` : '';
function estInputs(ex, pre) {
  const b = ex.base || {};
  const note = b.auto ? `<p class="muted small">Updated from your session on ${esc(niceDate(b.log))}.</p>` : '';
  return (ex.equip === 'bodyweight'
    ? `<div class="grid2 tight"><label>Added kg <input id="${pre}w" inputmode="decimal" value="${esc(b.w || '')}" placeholder="0 = none"></label><label>Max reps <input id="${pre}r" inputmode="numeric" value="${esc(b.w ? b.r : b.maxReps || '')}" placeholder="e.g. 10"></label></div>`
    : `<div class="grid2 tight"><label>kg <input id="${pre}w" inputmode="decimal" value="${esc(b.w || '')}" placeholder="e.g. 80"></label><label>Reps <input id="${pre}r" inputmode="numeric" value="${esc(b.r || '')}" placeholder="1 = your max"></label></div>`) + note;
}
const benchMap = p => ({ ...DEFAULT_BENCH, ...(p.bench || {}) });
const benchIds = p => [...new Set([...Object.values(benchMap(p)), ...(p.extraBench || [])])].filter(exById);
const resolver = (sessions, p) => makeResolver(benchFor(sessions, p), benchIds(p), p, id => (exById(id)?.name || '').toLowerCase());
/* Current strength on a benchmark: newest of its logged sessions or typed-in estimate. */
function benchFor(sessions, p) {
  return id => {
    const ex = exById(id); if (!ex) return null;
    const h = histFor(sessions, id).map(x => ({ ...x, s: summarize(x) })).find(x => x.s);
    const b = ex.base;
    const bw = +p.bw || 0;
    let fromH = null;
    if (h) {
      const rir = EFFORT[h.s.effort].rir;
      if (ex.equip === 'bodyweight') fromH = h.s.top > 0 ? (bw ? { e1: h.s.e1 === h.s.top ? bw + h.s.top : (bw + h.s.top) * (1 + (h.s.minR + rir) / 30) } : null) : { maxReps: Math.round(h.s.maxR + rir) };
      else fromH = { e1: planMax(histFor(sessions, id), b, today()) || h.s.e1 };
      if (fromH) fromH.date = h.date;
    }
    const pickB = b && (b.e1 > 0 || b.maxReps > 0) && (!fromH || b.date > fromH.date) ? b : fromH;
    return pickB ? { e1: pickB.e1 || 0, maxReps: pickB.maxReps || 0, date: pickB.date, name: ex.name.toLowerCase() } : null;
  };
}
const P = () => S.profile || { mode: 'hypertrophy', exp: 'intermediate', inc: 2.5, freq: 3 };
const dl = () => deloadStatus(Object.values(S.sessions), P(), S.meta, today());
function niceDate(d) {
  const dt = parseD(d);
  return dt.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}
function when(d) {
  const n = daysBetween(today(), d);
  return n <= 0 ? 'today' : n === 1 ? 'tomorrow' : `${niceDate(d)} (in ${n} days)`;
}
const cap = t => t.charAt(0).toUpperCase() + t.slice(1);
const lc = ms => ms.map(m => m.toLowerCase()).join(', ').replace(/, ([^,]*)$/, ' and $1');
/* Suggested next session: which day, and the first date its muscles have recovered. */
function nextHtml() {
  const ns = nextSession(loadSessions(), days(), exAny, P(), today());
  if (!ns) return '';
  const freq = +P().freq || 3, gap = Math.round(7 / freq);
  const plan = `At ${freq} session${freq > 1 ? 's' : ''} a week you'd train about every ${gap === 1 ? 'day' : gap + ' days'}.`;
  if (ns.kind === 'split') {
    const ds = days(), d = ds[ns.idx], r = ns.ready;
    const la = ns.limit.length && r[ns.limit[0]].act;
    const why = la
      ? `${la.label} ${ago(r[ns.limit[0]].from)} (${la.min} min, effort ${la.effort}/5) loaded ${lc(ns.limit)}, so ${ns.limit.length > 1 ? 'they need' : 'it needs'} about ${r[ns.limit[0]].need * 24} h.`
      : ns.limit.length
      ? `${cap(lc(ns.limit))} ${ns.limit.length > 1 ? 'were' : 'was'} trained ${esc(ago(r[ns.limit[0]].from))}${r[ns.limit[0]].need === 3 ? (r[ns.limit[0]].sets >= 6 ? ` with ${r[ns.limit[0]].sets} sets` : ` at effort ${r[ns.limit[0]].effort}/5`) + `, so ${ns.limit.length > 1 ? 'they need' : 'it needs'} about 72 h` : ` and ${ns.limit.length > 1 ? 'need' : 'needs'} about 48 h`}.`
      : `Its muscles are already recovered${ds.length > 1 ? ', since your last session trained other muscles' : ''}.`;
    return `<section class="band next"><h3>Next: ${esc(d.name)} · ${esc(when(ns.date))}</h3><p>${esc(why)}${ns.alt ? ` ${esc(ds[ns.alt.idx].name)} is ready sooner (${esc(when(ns.alt.date))}) if you want to train earlier.` : ''}</p><p class="muted">${esc(plan)}</p></section>`;
  }
  return `<section class="band next"><h3>Next session · ${esc(when(ns.date))}</h3><p>${ns.readyNow.length ? `Ready ${esc(when(ns.date))}: ${esc(lc(ns.readyNow))}.` : ''}${ns.later.length ? ` Still recovering: ${esc(ns.later.map(x => `${x.muscle.toLowerCase()} until ${when(x.date)}`).join(', '))}.` : ''}</p><p class="muted">${esc(plan)} Pick a split in Profile to get a planned day.</p></section>`;
}
/* ---------- body map ---------- */
/* Left-side shapes are mirrored for the right side; shapes on the midline (pair: false) are drawn once. */
const MIR = sh => `${sh}<g transform="matrix(-1 0 0 1 160 0)">${sh}</g>`;
const BM_SHAPES = {
  front: {
    Shoulders: MIR('<path d="M56 49 Q40 50 37 70 Q44 75 52 70 Q55 60 56 49Z"/>'),
    Chest: MIR('<path d="M59 55 Q78 52 79 57 L79 83 Q66 90 54 80 Q52 63 59 55Z"/>'),
    Biceps: MIR('<ellipse cx="43" cy="94" rx="6" ry="15"/>'),
    Core: MIR('<rect x="67" y="91" width="12" height="15" rx="4"/><rect x="67" y="109" width="12" height="15" rx="4"/><rect x="67" y="127" width="12" height="15" rx="4"/><path d="M67 145 L79 145 L79 160 Q71 157 67 150Z"/>'),
    Quads: MIR('<path d="M58 182 Q54 210 60 246 Q66 250 72 246 Q78 214 77 188 Q68 180 58 182Z"/>'),
    Calves: MIR('<ellipse cx="66" cy="282" rx="6" ry="19"/>')
  },
  back: {
    Shoulders: MIR('<path d="M56 49 Q40 50 37 70 Q44 75 52 70 Q55 60 56 49Z"/>'),
    Back: MIR('<path d="M79 48 Q66 48 58 52 L54 70 Q56 104 64 126 L79 136Z"/>'),
    Triceps: MIR('<ellipse cx="43" cy="94" rx="6" ry="15"/>'),
    Glutes: MIR('<path d="M56 160 Q56 176 66 182 Q76 184 79 176 L79 160Z"/>'),
    Hamstrings: MIR('<path d="M58 188 Q55 214 60 244 Q66 248 72 244 Q77 216 76 190 Q67 184 58 188Z"/>'),
    Calves: MIR('<path d="M60 262 Q56 278 62 296 Q67 300 72 296 Q76 278 72 262 Q66 258 60 262Z"/>')
  }
};
const BM_BODY = '<circle cx="80" cy="22" r="14"/><rect x="74" y="34" width="12" height="13" rx="4"/>'
  + '<path d="M56 47 Q80 41 104 47 Q118 51 120 68 L113 110 Q108 138 107 160 L53 160 Q52 138 47 110 L40 68 Q42 51 56 47Z"/>'
  + MIR('<path d="M38 68 Q33 94 34 113 Q40 117 47 113 Q49 92 52 72Z"/><path d="M34 115 Q30 140 31 160 Q36 163 41 160 Q44 138 47 115Z"/><circle cx="36" cy="168" r="5"/>'
  + '<path d="M53 158 L80 164 L80 186 Q66 178 52 180Z"/><path d="M53 178 Q50 214 57 252 L75 252 Q80 220 80 186Z"/><circle cx="66" cy="256" r="6"/>'
  + '<path d="M58 260 Q53 285 59 308 L73 308 Q79 285 75 260Z"/><ellipse cx="65" cy="312" rx="9" ry="4"/>');
const BM_WORD = { red: 'Still fatigued', yellow: 'Recovering', green: 'Recovered', none: 'Not trained in 2 weeks' };
function bmInfo(m, o) {
  if (!o.last) return `${m}: not trained in the last 2 weeks.`;
  const L = o.last;
  const what = [L.sets ? `${f1(L.sets)} set${L.sets === 1 ? '' : 's'}` : '', ...(L.acts || []).map(a => `${a.label.toLowerCase()} (${a.min} min)`)].filter(Boolean).join(' and ');
  return `${m}: ${what} ${ago(L.date)} at effort ${L.effort}/5. ${o.status === 'green' ? 'Recovered and ready.' : `${BM_WORD[o.status]}; fully recovered ${when(o.ready)}.`}`;
}
function bodyMapHtml() {
  const st = muscleStatus(loadSessions(), exAny, P(), today());
  if (!Object.values(st).some(o => o.last)) return '';
  const fig = (side, x) => `<g transform="translate(${x} 0)"><g class="bm-body">${BM_BODY}</g>${Object.entries(BM_SHAPES[side]).map(([m, sh]) => `<g class="bm-m bm-${st[m].status}" data-act="bm" data-m="${m}" tabindex="0" role="button" aria-label="${esc(bmInfo(m, st[m]))}"><title>${esc(bmInfo(m, st[m]))}</title>${sh}</g>`).join('')}<text x="80" y="334" text-anchor="middle" class="bm-lbl">${side === 'front' ? 'Front' : 'Back'}</text></g>`;
  const worst = MAP_MUSCLES.filter(m => st[m].status === 'red');
  return `<section><h2>Body map</h2>
    <p class="muted">Colour comes from your sets, effort and how long ago each muscle was trained. Tap a muscle for details.</p>
    <svg class="bodymap" viewBox="0 0 330 340" role="group" aria-label="Body map of training fatigue">${fig('front', 0)}${fig('back', 170)}</svg>
    <div class="bm-legend">${['red', 'yellow', 'green', 'none'].map(k => `<span><i class="bm-${k}"></i>${BM_WORD[k]}</span>`).join('')}</div>
    <p id="bm-info" class="muted" aria-live="polite">${worst.length ? `Most fatigued: ${esc(lc(worst))}.` : 'Nothing is heavily fatigued right now.'}</p></section>`;
}
/* ---------- other training ---------- */
let actForm = false;
function actHtml() {
  const list = actArr().filter(a => daysBetween(a.date, today()) <= 13);
  const opts = Object.entries(SPORTS).map(([k, x]) => `<option value="${k}">${esc(x.label)}</option>`).join('');
  return `<section><h2>Other training</h2>
    <p class="muted">Sport and cardio count toward the body map and your rest advice. Padel, football and other jump-heavy sports load your legs like a plyometric session.</p>
    ${hkReviewHtml()}
    ${list.length ? `<ul class="acts">${list.map(a => `<li><span><select class="asport" data-aid="${esc(a.id)}" aria-label="Sport">${Object.entries(SPORTS).map(([k, x]) => `<option value="${k}"${k === a.sport ? ' selected' : ''}>${esc(x.label)}</option>`).join('')}</select> ${esc(a.min)} min · ${esc(ago(a.date))}${a.source === 'health' ? ' · Health' : a.source === 'strava' ? ' · Strava' : ''}</span>
      <span class="aeff" role="group" aria-label="Effort">${[1, 2, 3, 4, 5].map(n => `<button class="${a.effort === n ? 'on' : ''}" data-act="act-eff" data-id="${esc(a.id)}" data-n="${n}" aria-label="Effort ${n}">${n}</button>`).join('')}</span>
      <button class="icon" data-act="act-rm" data-id="${esc(a.id)}" aria-label="Delete">✕</button></li>`).join('')}</ul><p class="muted small">Tap 1–5 to set how hard it was; imported workouts get a guess from calories per minute. If Zepp sends padel as "Other", pick Padel in the list.</p>` : ''}
    ${actForm ? `<div class="band form" id="actf"><div class="grid2"><label>Sport <select id="af-sport">${opts}</select></label><label>Date <input id="af-date" type="date" value="${today()}"></label><label>Minutes <input id="af-min" inputmode="numeric" placeholder="e.g. 75"></label><label>Effort (1–5) <select id="af-eff">${[1, 2, 3, 4, 5].map(n => `<option${n === 3 ? ' selected' : ''}>${n}</option>`).join('')}</select></label></div><div class="row"><button data-act="act-save">Save</button><button class="ghost" data-act="act-cancel">Cancel</button></div></div>`
      : `<div class="row"><button class="ghost" data-act="act-new">Log an activity</button></div>`}
    <details class="hk"${HOSTED && stravaOn === false ? ' open' : ''}><summary>${HOSTED ? 'Import from Strava or Apple Health' : 'Import from Apple Health (iPhone Shortcut)'}</summary>
      ${HOSTED ? stravaHtml() + `<details class="hk"><summary>Apple Health Shortcut instead</summary>${hkHostedSteps()}</details>` : `<p>A Shortcut reads your recent workouts (for example padel from your band via Zepp) and opens this page with them. Set it up once:</p>
      <ol>
        <li>In the Shortcuts app, tap <b>+</b> and name it <b>Send workouts</b>.</li>
        <li>Add <b>Find Health Samples</b>: Type <b>Workouts</b>, Start Date <b>is in the last 3 days</b>.</li>
        <li>Add <b>Repeat with Each</b>. Inside it add a <b>Text</b> action with, separated by hyphens: <b>Start Date</b> (tap it, Date Format Custom, <b>yyyyMMddHHmm</b>), <b>Type</b>, <b>Duration</b> (in minutes, rounded), <b>Total Energy</b> (rounded, optional). Example: <code>202612191930-Padel-75-640</code>.</li>
        <li>After End Repeat add <b>Combine Text</b> with <b>Custom</b> separator <code>-</code>, then <b>Replace Text</b>: find a space, replace with nothing.</li>
        <li>Add a <b>Text</b> action: <code>${esc(PAGE_URL)}#hk-</code> followed by the Updated Text. Then add <b>Open URLs</b>.</li>
        <li>Run it after training, or add an Automation (time of day, every evening) that runs it.</li>
      </ol>
      <p class="muted">If the page opens without importing, add <b>Copy to Clipboard</b> before Open URLs, then paste the text here:</p>`}
      <textarea id="hk-text" rows="3" placeholder="202612191930-Other-75-640"></textarea>
      <div class="row"><button class="ghost" data-act="hk-import">Import pasted text</button></div>
      <p class="muted small">New workouts show up on Today for you to keep or dismiss. Workouts shorter than <input id="hk-min" class="tiny" inputmode="numeric" value="${hkCfg().minMin}" aria-label="Minimum minutes"> min or lighter than <input id="hk-rate" class="tiny" inputmode="decimal" value="${hkCfg().minRate}" aria-label="Minimum kcal per minute"> kcal per minute are ignored, which drops most walks and commutes. Strength workouts are skipped because you log lifting here. Nothing is added twice.</p>
    </details></section>`;
}
const PAGE_URL = 'https://claude.ai/artifact/MWLLN5Yvdz68iu95LvFqm8';
/* Hosted app: the Shortcut posts straight to your account, so it can run as a silent evening automation. */
function hkHostedSteps() {
  if (syncMode === 'local') return '<p>Sign in first; the Shortcut sends workouts to your account.</p>';
  const C = window.TRAINLOG_CONFIG || {};
  return `<p>A Shortcut sends your recent workouts (for example from your band via Zepp) to your account in the background. Next time you open the app they show up on Today to check. Set it up once:</p>
      <ol>
        <li>In the Shortcuts app, tap <b>+</b> and name it <b>Send workouts</b>.</li>
        <li>Add <b>Find Health Samples</b>: Type <b>Workouts</b>, Start Date <b>is in the last 3 days</b>.</li>
        <li>Add <b>Repeat with Each</b>. Inside it add a <b>Text</b> action with, separated by hyphens: <b>Start Date</b> (tap it, Date Format <b>Custom</b>, <b>yyyyMMddHHmm</b>), <b>Type</b>, <b>Duration</b> (tap it, pick <b>Minutes</b>), <b>Total Energy</b>. Example: <code>202612191930-Other-75-640</code>.</li>
        <li>After End Repeat add <b>Combine Text</b>, separator <b>Custom</b> <code>-</code>.</li>
        <li>Add <b>Get Contents of URL</b> with this address: <code class="sel">${esc(C.url)}/rest/v1/rpc/hk_push</code> <button class="sm ghost" data-act="copy-t" data-t="${esc(C.url)}/rest/v1/rpc/hk_push">Copy</button><br>
          Tap <b>Show More</b>. Method <b>POST</b>. Add a header: key <code>apikey</code>, value <code class="sel">${esc(C.key)}</code> <button class="sm ghost" data-act="copy-t" data-t="${esc(C.key)}">Copy</button><br>
          Request Body <b>JSON</b>, two Text fields: <code>token</code> = your key below, and <code>payload</code> = <b>Combined Text</b>.</li>
        <li>Run it once to test, then open this app. Then in Shortcuts go to <b>Automation</b> → <b>+</b> → <b>Time of Day</b>, every evening, <b>Run Immediately</b>, and pick Send workouts.</li>
      </ol>
      <p>Your key: <code id="hk-tok" class="sel">${esc(hkToken || '…')}</code> <button class="sm ghost" data-act="hk-tok">Copy key</button></p>
      <p class="muted small">The key only lets the Shortcut add workouts to your list; it cannot read anything. Keep it private anyway. <button class="sm ghost" data-act="hk-newtok">Make a new key</button></p>
      <p class="muted">Or paste the Combined Text here:</p>`;
}
function stravaHtml() {
  if (syncMode === 'local') return '<p>Sign in first; Strava connects to your account.</p>';
  const C = window.TRAINLOG_CONFIG || {};
  if (!C.stravaClientId) return '<p class="muted">Strava is not set up yet.</p>';
  if (stravaOn) return `<p><b>Strava is connected.</b> New activities (for example padel from Zepp) show up on Today to check each time you open the app.</p>
      <div class="row"><button class="ghost" data-act="st-sync">Check Strava now</button><button class="ghost danger" data-act="st-off">Disconnect</button></div>`;
  return `<p>Connect Strava once. If Zepp sends your workouts to Strava, they show up on Today to check, with the sport type when Zepp sends it.</p>
      <div class="row"><button data-act="st-on">Connect Strava</button></div>`;
}
let hkToken = null;
function loadHkToken(fresh) {
  if (!window.trainlogAccount || !trainlogAccount.healthToken) return;
  trainlogAccount.healthToken(fresh).then(t => { hkToken = t; const el = $('#hk-tok'); if (el) el.textContent = t; if (fresh) toast('New key made. Put it in the Shortcut; the old one no longer works.'); }, () => toast('Could not reach your account for the key. Try again online.'));
}
function ago(d) {
  const n = daysBetween(d, today());
  return n === 0 ? 'today' : n === 1 ? 'yesterday' : n + ' days ago';
}
function setTxt(s, bw) { return bw ? (s.w > 0 ? `BW+${f1(s.w)}×${s.r}` : `${s.r}`) : `${f1(s.w)}×${s.r}`; }

let toastT;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), Math.max(3500, msg.length * 60));
}

/* ---------- router ---------- */
const VIEWS = ['home', 'train', 'history', 'progress', 'library', 'profile'];
function view() { const h = location.hash.slice(1); return VIEWS.includes(h) ? h : 'home'; }
function go(v) { if (location.hash.slice(1) !== v) location.hash = v; else render(); }
addEventListener('hashchange', () => { if (checkHashImport()) return; render(); scrollTo(0, 0); });

function render() {
  let v = view();
  if (!S.profile && v !== 'profile') v = 'profile';
  document.querySelectorAll('nav a').forEach(a => a.classList.toggle('on', a.dataset.v === v));
  app.innerHTML = ({ home: v_home, train: v_train, history: v_history, progress: v_progress, library: v_library, profile: v_profile })[v]();
  if (v === 'progress') drawChart();
}

/* ---------- home ---------- */
function v_home() {
  const p = P(), M = MODES[p.mode];
  const all = sessArr();
  const last = all[0];
  const d = dl();
  const wk = all.filter(s => daysBetween(s.date, today()) <= 6).length;
  const vol = weeklySets(all, exById, today());
  const [vlo, vhi] = M.vol;
  const muscles = Object.keys(vol).sort((a, b) => vol[b] - vol[a]);
  let banner = '';
  if (d.state === 'active') banner = `<section class="band dl"><h3>Deload week until ${esc(niceDate(d.until))}</h3><p>Half the sets, about 10% lighter, stop at effort 2. Plans already account for it.</p><button class="ghost" data-act="dl-end">End deload early</button></section>`;
  else if (d.state === 'due') banner = `<section class="band dl"><h3>Time for a deload</h3><ul>${d.reasons.map(r => `<li>${esc(r)}</li>`).join('')}</ul><p>One lighter week lets fatigue clear so your strength shows again.</p><div class="row"><button data-act="dl-start">Deload this week</button><button class="ghost" data-act="dl-snooze">Not now</button></div></section>`;
  else if (d.note) banner = `<p class="muted">${esc(d.note)}</p>`;
  if ((+p.freq || 3) < 2) banner += `<section class="band dl"><h3>Aim for 2+ sessions a week</h3><p>Strength gains are clearly larger with at least two sessions per week (ACSM 2026). You can change your plan in Profile.</p></section>`;

  const cta = S.draft && S.draft.stage === 'log'
    ? `<button class="big" data-go="train">Continue your session<span>${S.draft.entries.length} exercises, started ${esc(ago(S.draft.date))}</span></button>`
    : `<button class="big" data-go="train">Start a session<span>Pick your exercises and get today's weights</span></button>`;

  return `
  <header class="hero">
    <p class="kicker">${esc(M.label)} · ${esc(EXP[p.exp]?.label || '')} training</p>
    <h1>${last ? `Last session ${esc(ago(last.date))}` : 'Ready for your first session'}</h1>
    <p class="sub">${wk} of ${p.freq || 3} planned sessions in the last 7 days${d.weeks ? ` · week ${d.weeks + 1} of this block` : ''}</p>
    ${cta}
  </header>
  ${storageBanner()}${dbBanner()}
  ${banner}
  ${S.draft && S.draft.stage === 'log' ? '' : nextHtml()}
  ${bodyMapHtml()}
  ${actHtml()}
  ${(() => { const rows = forecastRows(3).filter(x => !x.none); return rows.length ? `<section><h2>In ${+P().horizon || 4} months you could hit</h2>${forecastHtml(rows, true)}<a class="more" href="#progress">Full forecast</a></section>` : ''; })()}
  <section>
    <h2>Hard sets per muscle, last 7 days</h2>
    ${muscles.length ? `<p class="muted">Your goal range for ${esc(M.label.toLowerCase())} is ${vlo}–${vhi} sets per muscle per week.</p>
    <div class="bars">${muscles.map(m => {
      const n = vol[m], pct = Math.min(100, n / (vhi * 1.25) * 100);
      const cls = n < vlo ? 'lo' : n > vhi ? 'hi' : 'ok';
      return `<div class="bar"><span>${esc(m)}</span><div class="track"><i class="${cls}" style="width:${pct}%"></i><b style="left:${vlo / (vhi * 1.25) * 100}%;width:${(vhi - vlo) / (vhi * 1.25) * 100}%"></b></div><em>${n}</em></div>`;
    }).join('')}</div>` : '<p class="muted">Log a session to see your weekly volume.</p>'}
  </section>
  <section>
    <h2>Recent sessions</h2>
    ${all.length ? all.slice(0, 3).map(s => sessCard(s)).join('') + `<a class="more" href="#history">All sessions</a>` : '<p class="muted">Nothing logged yet.</p>'}
  </section>`;
}

function sessCard(s, full) {
  const rows = (s.entries || []).map(e => {
    const ex = exById(e.exId) || { name: 'Deleted exercise', equip: '' };
    const bw = ex.equip === 'bodyweight';
    return `<li><strong>${esc(ex.name)}</strong> <span>${e.sets.map(x => esc(setTxt(x, bw))).join(', ')}</span> <em class="eff e${e.effort}">${e.effort}/5</em>${e.note ? `<small>${esc(e.note)}</small>` : ''}</li>`;
  }).join('');
  return `<article class="sess"><header><h3>${esc(niceDate(s.date))}</h3><span class="muted">${esc(ago(s.date))}</span>${s.zone != null ? `<span class="tag${s.zone ? '' : ' soft'}">${ZONES[s.zone]}</span>` : ''}${s.deload ? '<span class="tag">Deload</span>' : ''}${s.readiness === 'low' ? '<span class="tag soft">Felt rough</span>' : ''}</header><ul>${rows}</ul>${full ? `<div class="row"><button class="ghost" data-act="edit" data-id="${esc(s.id)}">Edit</button><button class="ghost danger" data-act="del" data-id="${esc(s.id)}">Delete</button></div>` : ''}</article>`;
}

/* ---------- splits ---------- */
const days = () => splitDays(P());
const nextUp = () => nextDay(Object.values(S.sessions), days(), exById, today());
/* Exercises for a split day: what you did last time on that day, else defaults with your benchmark lifts swapped in. */
function dayExercises(i) {
  const ds = days(), d = ds[i]; if (!d) return [];
  const prev = sessArr().find(s => dayOf(s, ds, exById) === i);
  if (prev) return [...new Set(prev.entries.map(e => e.exId))].filter(id => exById(id) && !exById(id).hidden);
  const bm = benchMap(P());
  const swap = { squat: bm.squat, 'bb-bench': bm.push, ohp: bm.press, pullup: bm.back, rdl: bm.hinge !== 'deadlift' ? bm.hinge : 'rdl' };
  const base = d.ex || d.muscles.filter(m => MUSCLE_DEFAULT[m]).slice(0, 6).map(m => MUSCLE_DEFAULT[m]);
  const jumps = MODES[P().mode]?.power && d.muscles.includes('Quads') ? ['pogo', 'cmj'] : [];
  return [...new Set([...jumps, ...base.map(id => swap[id] || id)])].filter(id => exById(id) && !exById(id).hidden);
}
function splitNote(dd, freq) {
  const f = splitFrequency(dd, freq);
  if (!f) return '';
  const parts = [];
  if (f.low.length) parts.push(`With ${freq} session${freq > 1 ? 's' : ''} a week, ${f.low.length === MAIN_MUSCLES.length ? 'every muscle' : f.low.join(', ').toLowerCase()} ${f.low.length === 1 || f.low.length === MAIN_MUSCLES.length ? 'gets' : 'get'} trained about ${f.per[f.low[0]] < 1.2 ? 'once' : f.per[f.low[0]].toFixed(1).replace('.0', '') + ' times'} a week. Twice a week builds more muscle than once with the same weekly sets (Schoenfeld et al. 2016) and helps strength too (Pelland et al. 2024). Add sessions or pick a split with fewer days.`);
  if (f.missing.length) parts.push(`Not in any day: ${f.missing.join(', ').toLowerCase()}.`);
  return parts.length ? `<p class="band dl">${esc(parts.join(' '))}</p>` : `<p class="muted">Each main muscle gets trained about ${Math.min(...MAIN_MUSCLES.map(m => f.per[m]).filter(x => x > 0)).toFixed(1).replace('.0', '')}+ times a week. That meets the twice-a-week mark.</p>`;
}
function dayRow(d) {
  d = d || { name: '', muscles: [] };
  return `<fieldset class="cday"><legend><input class="cday-name" value="${esc(d.name)}" placeholder="Day name, e.g. Upper A" aria-label="Day name"></legend><div class="chips">${MUSCLES.filter(m => m !== 'Jumps').map(m => `<label class="chip mchk"><input type="checkbox" value="${esc(m)}"${d.muscles.includes(m) ? ' checked' : ''}> ${esc(m)}</label>`).join('')}</div><button class="ghost sm" data-act="cday-rm">Remove day</button></fieldset>`;
}
function readCustomDays() {
  return [...document.querySelectorAll('.cday')].map((f, i) => ({ name: f.querySelector('.cday-name').value.trim() || 'Day ' + (i + 1), muscles: [...f.querySelectorAll('input[type=checkbox]:checked')].map(c => c.value) })).filter(d => d.muscles.length);
}
function updSplitNote() {
  const k = $('#pf-split')?.value; if (!k) return;
  $('#cdays').hidden = k !== 'custom';
  const dd = k === 'custom' ? readCustomDays() : SPLITS[k].days;
  $('#split-note').innerHTML = splitNote(dd, +$('#pf-freq').value || 3);
}

/* ---------- train: pick exercises ---------- */
function v_train() {
  if (S.draft && S.draft.stage === 'log') return logView();
  const d = dl();
  if (pick.deload == null) pick.deload = d.state === 'active';
  const list = allEx();
  const q = pick.q.toLowerCase();
  const shown = list.filter(x => (!pick.m || x.muscle === pick.m) && (!q || x.name.toLowerCase().includes(q)));
  const recent = sessArr().slice(0, 4);
  const ds = days(), nx = nextUp();
  const di = pick.day ?? nx.idx;
  const warn = recoveryWarnings(pick.ids, loadSessions(), exAny, P(), today());
  const perf = isPerf(), zone = pickZone();
  const nJump = pick.ids.filter(id => isJump(exById(id))).length;
  return `
  <header class="hero slim"><p class="kicker">New session</p><h1>What are you training today?</h1>
  <p class="sub">Trained without the app? <button class="linkbtn" data-act="past">Log a past session</button></p></header>
  ${ds.length ? `<section><h2>Your split: ${esc(SPLITS[P().split]?.label || '')}</h2>
    ${ds.length > 1 ? `<div class="chips">${ds.map((d, i) => `<button class="chip${i === di ? ' on' : ''}" data-act="day" data-i="${i}">${esc(d.name)}${i === nx.idx ? ' · next' : ''}</button>`).join('')}</div>` : ''}
    <p class="muted">${ds.length > 1 ? (nx.last ? `Last time was ${esc(ds[nx.last.idx].name)}, ${esc(ago(nx.last.date))}, so ${esc(ds[nx.idx].name)} is next.` : `Start with ${esc(ds[nx.idx].name)}.`) : 'Every session trains the whole body.'} ${esc(ds[di].name)} covers ${esc(ds[di].muscles.join(', ').toLowerCase())}.${(() => { const ns = nextSession(loadSessions(), [ds[di]], exAny, P(), today()); return ns && ns.date > today() ? ` Its muscles are recovered ${esc(when(ns.date))}.` : ''; })()}</p>
    <div class="row"><button class="ghost" data-act="dayfill">Add my ${esc(ds[di].name)} exercises</button></div></section>` : ''}
  ${recent.length ? `<section><h2>Repeat a past session</h2><div class="chips">${recent.map(s => `<button class="chip" data-act="repeat" data-id="${esc(s.id)}">${esc(niceDate(s.date))}: ${esc(s.entries.slice(0, 2).map(e => exById(e.exId)?.name || '').join(', '))}${s.entries.length > 2 ? ' +' + (s.entries.length - 2) : ''}</button>`).join('')}</div></section>` : ''}
  <section>
    <h2>Today's exercises <span class="muted">${pick.ids.length || ''}</span></h2>
    ${pick.ids.length ? `<ol class="picked">${pick.ids.map((id, i) => `<li><span>${esc(exById(id)?.name)}</span><button class="icon" data-act="up" data-i="${i}" aria-label="Move up"${i ? '' : ' disabled'}>↑</button><button class="icon" data-act="unpick" data-id="${esc(id)}" aria-label="Remove">✕</button></li>`).join('')}</ol>` : '<p class="muted">Tap exercises below to add them in the order you will do them.</p>'}
    ${nJump > 3 ? `<div class="band dl"><h3>That's a lot of jumping</h3><p>${nJump} jump exercises. Two or three are plenty: about 40 jumps in total works as well as far more, and every jump stays sharp.</p></div>` : ''}
    ${warn.length ? `<div class="band dl"><h3>Not fully recovered</h3><ul>${warn.map(w => `<li>${esc(w.muscle)}: trained ${w.days === 0 ? 'earlier today' : w.days === 1 ? 'yesterday' : w.days + ' days ago'}${w.need === 72 ? ` at effort ${w.effort}/5` : ''}. ${w.need === 72 ? 'After a hard session, speed and jump height take about 72 h to come back.' : 'A muscle needs about 48 h before it is trained hard again.'}</li>`).join('')}</ul><p>Pick other muscles today, or keep it light.</p></div>` : ''}
  </section>
  <section>
    <input id="q" type="search" placeholder="Search exercises" value="${esc(pick.q)}" autocomplete="off">
    <div class="chips scroll">${['', ...MUSCLES].map(m => `<button class="chip${pick.m === m ? ' on' : ''}" data-act="muscle" data-m="${esc(m)}">${m || 'All'}</button>`).join('')}</div>
    <div class="exlist">${shown.map(x => `<button class="ex${pick.ids.includes(x.id) ? ' on' : ''}" data-act="pick" data-id="${esc(x.id)}"><span>${esc(x.name)}</span><small>${esc(x.muscle)} · ${esc(x.equip)}</small></button>`).join('') || '<p class="muted">No match.</p>'}</div>
    <a class="more" href="#library" data-act="newex">Add your own exercise</a>
  </section>
  ${perf ? `<section>
    <h2>Fast or heavy?</h2>
    <div class="seg" role="group" aria-label="Session type">${ZONES.map((l, k) => `<button class="${zone === k ? 'on' : ''}" aria-pressed="${zone === k}" data-act="zone" data-k="${k}">${l}</button>`).join('')}</div>
    <p class="muted">${zone ? 'Heavy session: sets of 3 at about 80% of your max, long rests.' : 'Fast session: about 55–67% of your max, every rep as fast as you can.'} ${P().undulate
      ? (pick.zone == null || pick.zone === nextZone(sessArr(), pick.ids, exById, P()) ? 'Picked for you: the app alternates fast and heavy.' : 'You changed this. The app would have picked the other one.')
      : 'Every session is fast unless you pick heavy. <button class="linkbtn" data-act="vary-on">Alternate fast and heavy for me</button>'}</p>
  </section>` : ''}
  <section>
    <h2>How do you feel today?</h2>
    <div class="seg">${[['low', 'Rough'], ['ok', 'Normal'], ['high', 'Great']].map(([k, l]) => `<button class="${pick.readiness === k ? 'on' : ''}" data-act="ready" data-k="${k}">${l}</button>`).join('')}</div>
    <p class="muted">Rough means poor sleep, stress, soreness or illness. It trims today's plan a little.</p>
    <label class="check"><input type="checkbox" id="dlchk"${pick.deload ? ' checked' : ''}> Make this a deload session</label>
    <label class="check"><input type="checkbox" id="ordchk"${pick.order ? ' checked' : ''}> Put exercises in the best order${P().mode === 'strength' || P().mode === 'performance' ? ' (explosive lifts, then your benchmark lifts, then the rest)' : ' (big compound lifts before isolation)'}</label>
  </section>
  <div class="dock"><button class="big" data-act="plan"${pick.ids.length ? '' : ' disabled'}${perf && pick.ids.length ? `>Get my ${ZONES[zone].toLowerCase()} plan` : '>Get my plan'}${pick.ids.length ? ` for ${pick.ids.length} exercise${pick.ids.length > 1 ? 's' : ''}` : ''}</button></div>`;
}

/* Performance sessions are fast or heavy as a whole; the choice is made here and stored with the session. */
const ZONES = ['Fast', 'Heavy'];
const isPerf = () => !!MODES[P().mode]?.power;
const pickZone = () => pick.zone ?? nextZone(sessArr(), pick.ids, exById, P());
const moveTxt = items => { const t = moveTotals(items); return MOVES.filter(k => t[k] > 0).map(k => `${k} ${f1(t[k])}`).join(' · '); };
function buildPlan() {
  const p = P(), t = today();
  const sessions = Object.values(S.sessions);
  const ids = pick.order ? orderIds(pick.ids, p) : pick.ids;
  const zone = isPerf() ? pickZone() : null;
  const sets = zone != null ? budgetSets(ids.map(exById), zone) : {};
  const entries = ids.map(id => entryFor(id, sessions, p, t, zone, sets[id]));
  put('draft', { stage: 'log', date: t, readiness: pick.readiness, deload: !!pick.deload, ...(zone != null ? { zone } : {}), entries, started: Date.now() });
  pick = { ids: [], q: '', m: '', readiness: 'ok', deload: null, order: true, day: null, zone: null };
  render(); scrollTo(0, 0);
}
/* ACSM 2026: strength gains are larger when a lift is trained at the start of the session.
   Power and Olympic-style lifts go first (they need you fresh), then your benchmark lifts, other compounds, isolation last. */
const POWER_LIFTS = ['clean', 'thruster', 'kb-swing', 'burpee', 'sq-clean', 'hang-clean', 'hang-pclean', 'clean-jerk', 'snatch', 'power-snatch', 'hang-snatch', 'hang-psnatch', 'clean-pull', 'snatch-pull', 'push-press', 'push-jerk', 'split-jerk', 'db-snatch', 'db-clean', 'db-thruster', 'db-push-press'];
function orderIds(ids, p) {
  const bench = benchIds(p);
  const rank = id => {
    const ex = exById(id) || {};
    /* Jumps first, while fresh: easy hops as a primer, then max jumps, then harder plyometrics. */
    if (isJump(ex)) return ex.jump === 'max' ? -2 : ex.lvl === 'low' ? -3 : -1;
    if (POWER_LIFTS.includes(id)) return 0;
    if (p.mode === 'performance' && ex.comp && ex.equip === 'barbell' && (exMoves(ex).squat === 1 || exMoves(ex).hinge === 1)) return 1;
    if ((p.mode === 'strength' || p.mode === 'performance') && bench.includes(id)) return 1;
    if (ex.comp && ex.equip === 'barbell') return 2;
    if (ex.comp) return 3;
    return 4;
  };
  return ids.map((id, i) => [id, i]).sort((x, y) => rank(x[0]) - rank(y[0]) || x[1] - y[1]).map(x => x[0]);
}
/* zone: 0 fast, 1 heavy; sets: this lift's share of the session's sets per movement (both Performance mode only). */
function entryFor(id, sessions, p, t, zone, sets) {
  const ex = exById(id);
  const derived = deriveBase(ex, resolver(sessions, p), p);
  const sug = suggest(ex, histFor(sessions, id), p, { today: t, derived, readiness: (S.draft && S.draft.readiness) || pick.readiness, deload: S.draft ? S.draft.deload : !!pick.deload, zone, sets });
  if (sets) sug.why.push(`Sets are shared per movement: about ${MOVE_TARGET} each for push, pull, squat and hinge across the session. This lift gets ${sug.sets}.`);
  return { exId: id, sug, zone: sug.zone ?? null, ...(sets ? { share: sets } : {}), effort: 0, note: '', sets: Array.from({ length: sug.sets }, () => ({ w: sug.weight == null ? '' : sug.weight, r: '', done: false })) };
}

/* Added during a session: it gets the sets its movements still have room for. */
function addedEntry(id) {
  const D = S.draft, fixed = {};
  for (const en of D.entries) fixed[en.exId] = en.share || en.sets.length;
  const sets = D.zone != null ? budgetSets([...D.entries.map(en => en.exId), id].map(exById), D.zone, fixed)[id] : undefined;
  return entryFor(id, Object.values(S.sessions), P(), today(), D.zone, sets);
}
/* A session done without the app: no plan, just empty rows to fill in. The weight starts from the last time you did it. */
function pastEntry(id) {
  const last = histFor(Object.values(S.sessions), id)[0];
  const lw = last && last.sets && last.sets.length ? last.sets[0].w : '';
  /* Bodyweight: 0 added kg unless you added weight last time, so you only type the reps. */
  const w = (exById(id) || {}).equip === 'bodyweight' ? (+lw || 0) : lw === 0 ? '' : lw;
  return { exId: id, sug: null, zone: null, effort: 0, note: '', sets: Array.from({ length: 3 }, () => ({ w, r: '', done: false })) };
}
function startPast() {
  if (S.draft) { toast('Finish or discard the session you have open first.'); go('train'); return; }
  put('draft', { stage: 'log', past: true, date: addDays(today(), -1), readiness: 'ok', deload: false, entries: [], started: Date.now() });
  go('train');
}
/* ---------- train: log ---------- */
function logView() {
  const D = S.draft;
  const effortRow = (i, e) => `<div class="effort" role="group" aria-label="How hard was it">${EFFORT.slice(1).map(x => `<button class="e${x.n}${e === x.n ? ' on' : ''}" data-act="eff" data-i="${i}" data-n="${x.n}"><b>${x.n}</b><span>${x.label}</span></button>`).join('')}</div>`;
  const cards = D.entries.map((en, i) => {
    const ex = exById(en.exId) || { name: 'Deleted exercise', equip: '' };
    const g = en.sug;
    const bw = ex.equip === 'bodyweight';
    const pair = dbPair(ex);
    const wTxt = g ? (g.weight == null ? 'pick a weight' : bw ? (g.weight > 0 ? `+${f1(g.weight)} kg` : 'bodyweight') : pair ? `${f1(g.weight)} kg total (${f1(g.weight / 2)} each)` : `${f1(g.weight)} kg`) : '';
    return `<article class="card" id="c${i}">
      <header><h3>${esc(ex.name)}</h3><button class="icon" data-act="rm" data-i="${i}" aria-label="Remove exercise">✕</button></header>
      ${g ? `${g.zoneLabel ? `<span class="tag">${esc(g.zoneLabel)} day</span>` : ''}<p class="plan"><strong>${g.sets} × ${g.reps}</strong> reps · <strong>${esc(wTxt)}</strong><span>effort ${esc(g.target)} · rest ${esc(g.rest)}</span></p>
      <details><summary>Why this plan</summary><ul>${g.why.map(w => `<li>${esc(w)}</li>`).join('')}</ul>${g.warmup ? `<p class="muted">Warm-up: ${esc(g.warmup.join(', '))}</p>` : ''}</details>` : ''}
      ${g && (g.flags.includes('new') || g.flags.includes('base')) ? `<details class="est"${g.flags.includes('new') ? ' open' : ''}><summary>${g.flags.includes('new') ? 'Enter your max or a recent best set' : ((exById(en.exId) || {}).base ? 'Change your starting estimate' : 'Use your own number instead')}</summary>
        <p class="muted">${bw ? 'The most clean reps you can do in one set. Add the extra kg if you used a vest, belt or dumbbell.' : 'Your 1-rep max (reps = 1), or a recent hard set like 80 kg × 5. A guess is fine.'}</p>
        ${estInputs(ex, 'e' + i)}<div class="row"><button class="sm" data-act="est" data-i="${i}">Update plan</button></div></details>` : ''}
      <table class="sets"><thead><tr><th>Set</th><th>${bw ? 'Added kg' : pair ? 'kg, both' : ex.equip === 'dumbbell' ? 'kg, 1 dumbbell' : 'kg'}</th><th>Reps</th><th></th></tr></thead><tbody>
      ${en.sets.map((s, j) => `<tr class="${s.done ? 'done' : ''}"><td>${j + 1}</td>
        <td><input inputmode="decimal" id="w${i}_${j}" data-i="${i}" data-j="${j}" data-f="w" value="${esc(s.w)}" placeholder="${g && g.weight != null ? esc(g.weight) : '0'}" aria-label="Weight set ${j + 1}"></td>
        <td><input inputmode="numeric" id="r${i}_${j}" data-i="${i}" data-j="${j}" data-f="r" value="${esc(s.r)}" placeholder="${g ? esc(g.reps) : ''}" aria-label="Reps set ${j + 1}"></td>
        <td><button class="tick" data-act="tick" data-i="${i}" data-j="${j}" aria-label="Set done">✓</button></td></tr>`).join('')}
      </tbody></table>
      ${pair ? '<p class="muted small">Dumbbell weights are the total of both dumbbells: two 20 kg dumbbells is 40.</p>' : ''}
      <div class="row"><button class="ghost sm" data-act="addset" data-i="${i}">Add set</button>${en.sets.length > 1 ? `<button class="ghost sm" data-act="delset" data-i="${i}">Remove set</button>` : ''}</div>
      <p class="lbl">How hard was this exercise overall?</p>
      ${effortRow(i, en.effort)}
      <input class="note" id="n${i}" data-i="${i}" data-f="note" value="${esc(en.note)}" placeholder="Note (optional)">
    </article>`;
  }).join('');
  return `
  ${D.past ? `<header class="hero slim"><p class="kicker">Past session</p>
  <h1>Log a session you did</h1>
  <p class="sub">Set the date, add each exercise you did, and fill in kg and reps for every set. It counts toward your history, recovery and next plans like any session.</p>` : `<header class="hero slim"><p class="kicker">${D.editId ? 'Editing session' : D.deload ? 'Deload session' : 'Session in progress'}${D.readiness === 'low' ? ' · feeling rough' : ''}</p>
  <h1>${D.editId || D.zone == null ? "Today's plan" : `${ZONES[D.zone]} session`}</h1>
  ${D.zone != null && !D.editId ? `<p class="sub">${D.zone ? 'Sets of 3 at about 80% of your max, with long rests.' : 'Moderate loads, every rep as fast as you can.'} Planned sets per movement: ${esc(moveTxt(D.entries.filter(en => en.sug).map(en => ({ ex: exById(en.exId), sets: en.sug.sets }))) || 'none')}.</p>` : ''}
  <p class="sub">Tap ✓ when a set is done; it fills in the planned reps if you leave them empty. Change any number to what you actually did.</p>`}
  <label class="inline">Date <input type="date" id="d-date" value="${esc(D.date)}" max="${today()}"></label></header>
  <div class="cards">${cards}</div>
  ${D.past && !D.entries.length ? '<section><p class="muted">No exercises yet. Add the first one below.</p></section>' : ''}
  <section class="addex"><label>Add an exercise <select id="addex"><option value="">Choose…</option>${allEx().filter(x => !D.entries.some(e => e.exId === x.id)).map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select></label></section>
  <p id="err" class="err" role="alert"></p>
  <section class="row"><button class="ghost danger" data-act="discard">${D.editId ? 'Cancel edit' : D.past ? 'Cancel' : 'Discard session'}</button></section>
  <div class="dock"><button class="big" data-act="finish">${D.editId ? 'Save changes' : D.past ? 'Save past session' : 'Finish and save'}</button></div>`;
}

function finishSession() {
  const D = S.draft;
  const entries = [];
  const missing = [], noW = [];
  D.entries.forEach((en, i) => {
    const ex = exById(en.exId);
    if (ex && ex.equip !== 'bodyweight' && en.sets.some(s => parseInt(s.r, 10) > 0 && String(s.w).trim() === '')) noW.push(i);
    const sets = en.sets.map(s => ({ w: +String(s.w).replace(',', '.') || 0, r: parseInt(s.r, 10) || 0 })).filter(s => s.r > 0);
    if (!sets.length) return;
    if (!en.effort) missing.push(i);
    entries.push({ exId: en.exId, sets, effort: en.effort, note: en.note || '', ...(en.zone != null ? { zone: en.zone } : {}) });
  });
  const err = $('#err');
  if (!entries.length) { err.textContent = D.past && !D.entries.length ? 'Add at least one exercise you did.' : 'Log the reps of at least one set before saving.'; return; }
  if (noW.length) {
    err.textContent = 'Enter the weight you used for every set you did.';
    $('#c' + noW[0]).scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  if (missing.length) {
    err.textContent = 'Rate how hard each exercise was (1–5). The next plan depends on it.';
    $('#c' + missing[0]).scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  const id = D.editId || uid();
  const prev = sessArr().filter(s => s.id !== id);
  let prs = 0;
  for (const e of entries) {
    const s = summarize(e);
    const old = histFor(prev, e.exId).map(summarize).filter(Boolean);
    if (maxState([{ date: '', sets: e.sets }, ...histFor(prev, e.exId)], (exById(e.exId) || {}).base)) {
      /* A single is recorded: a best is more weight, or the same weight for more reps. */
      const w = Math.max(0, ...old.map(x => x.top)), reps = (x, k) => Math.max(0, ...x.sets.filter(y => (+y.w || 0) === k).map(y => y.r));
      if (s && w > 0 && (s.top > w || (s.top === w && reps(e, w) > Math.max(...histFor(prev, e.exId).map(h => reps(h, w)))))) prs++;
      continue;
    }
    const best = Math.max(0, ...old.map(x => x.e1));
    if (s && s.e1 > 0 && best > 0 && s.e1 > best) prs++;
  }
  put('s_' + id, { id, date: D.date || today(), readiness: D.readiness || 'ok', deload: !!D.deload, ...(D.zone != null ? { zone: D.zone } : {}), entries, savedAt: (S.sessions[id] || {}).savedAt || Date.now() });
  put('draft', null);
  const up = benchTxt(syncBench());
  go('home');
  toast((D.editId ? 'Session updated.' : D.past ? `Past session from ${niceDate(D.date)} saved. Your next plans take it into account.` : `Saved.${prs ? ` ${prs} new best${prs > 1 ? 's' : ''}!` : ''} Your next plan is ready whenever you are.`) + up);
}

/* ---------- history ---------- */
function v_history() {
  const all = sessArr();
  return `<header class="hero slim"><p class="kicker">History</p><h1>${all.length} session${all.length === 1 ? '' : 's'} logged</h1>
  <p class="sub">Trained without the app? Add it here so your plans and recovery know about it.</p>
  <div class="row"><button class="ghost" data-act="past">Log a past session</button></div></header>
  <section>${all.map(s => sessCard(s, true)).join('') || '<p class="muted">Nothing yet.</p>'}</section>`;
}

/* ---------- forecast ---------- */
function currentFor(id) {
  const ex = exById(id); if (!ex) return null;
  const p = P(), sessions = Object.values(S.sessions);
  const logs = histFor(sessions, id), body = ex.equip === 'bodyweight' ? +p.bw || 0 : 0, am = maxState(logs, ex.base, body);
  if (am && (ex.equip !== 'bodyweight' || body)) return { ex, v: body + am.v, isReps: false, real: am.real, body, derived: false,
    hist: maxSoFar(logs).filter(x => x.v > 0).map(x => ({ date: x.date, v: body + x.v })).reverse() };
  let b = resolver(sessions, p)(id), derived = !benchFor(sessions, p)(id);
  if (!b) { const d = deriveBase(ex, resolver(sessions, p), p); if (d) { b = { e1: d.e1 || 0, maxReps: d.maxReps || 0, date: d.date }; derived = true; } }
  if (!b) return null;
  const isReps = !(b.e1 > 0);
  const hist = histFor(sessions, id).map(x => ({ date: x.date, s: summarize(x) })).filter(x => x.s)
    .map(x => ({ date: x.date, v: isReps ? (x.s.top === 0 ? x.s.maxR + EFFORT[x.s.effort].rir : 0) : x.s.e1 }));
  return { ex, v: isReps ? b.maxReps : b.e1, isReps, hist, derived };
}
function forecastRows(n) {
  const p = P(), months = +p.horizon || 4;
  return benchIds(p).slice(0, n).map(id => {
    const c = currentFor(id);
    if (!c) { const ex = exById(id); return ex ? { ex, none: true } : null; }
    return { ...c, f: forecast(c.v, months, p, c.hist, c.isReps, ceilingFor(id, p, c.isReps)), months };
  }).filter(Boolean);
}
const r05 = x => Math.round(x * 2) / 2;
function forecastHtml(rows, compact) {
  return `<div class="fc">${rows.map(x => {
    if (x.none) return `<div class="fcr none"><b>${esc(x.ex.name)}</b><span class="muted">Enter a max for it under Benchmark lifts in Profile to get a forecast.</span></div>`;
    const u = x.isReps ? ' reps' : ' kg';
    const now = x.isReps ? Math.round(x.v) : r05(x.v), mid = x.isReps ? Math.round(x.f.mid) : r05(x.f.mid);
    const lo = x.isReps ? Math.round(x.f.lo) : Math.round(x.f.lo), hi = x.isReps ? Math.round(x.f.hi) : Math.round(x.f.hi);
    const gain = mid - now;
    return `<div class="fcr"><b>${esc(x.ex.name)}</b>
      <div class="fcn"><span>${now}${u}<small>${x.isReps ? 'max reps now' : `${x.real ? '' : 'est. '}max now${x.body ? ', with body weight' : ''}`}${x.derived ? ', estimated' : ''}</small></span><i aria-hidden="true">→</i><strong>${mid}${u}<small>in ${x.months} month${x.months > 1 ? 's' : ''}${gain > 0 ? `, +${f1(gain)}` : ''}</small></strong></div>
      ${compact ? '' : `<p class="muted">Likely range ${lo}–${hi}${u}. Month by month: ${x.f.path.slice(1).map((v, i) => `${i + 1}: ${x.isReps ? Math.round(v) : r05(v)}`).join(' · ')}${x.f.trend != null ? '. Includes your own trend so far.' : ''}</p>
      ${x.f.level != null ? `<p class="muted">You're at ${Math.round(x.f.level * 100)}% of a world-class level for your body weight, so ${x.f.head >= 1 ? 'there is lots of room to grow' : x.f.head >= 0.5 ? 'gains come a bit slower' : 'each extra kilo is hard won'}.</p>` : ''}`}
    </div>`;
  }).join('')}</div>`;
}

/* ---------- progress ---------- */
let progEx = null;
function v_progress() {
  const all = sessArr();
  const p = P();
  const fc = `<header class="hero slim"><p class="kicker">Progress</p><h1>Where you're heading</h1>
  <p class="sub">If you keep training ${p.freq || 3}× a week with your ${esc(MODES[p.mode].label.toLowerCase())} goal.</p>
  <label class="inline">Look ahead <select id="fc-h">${[1, 2, 3, 4, 6, 9, 12].map(m => `<option value="${m}"${(+p.horizon || 4) === m ? ' selected' : ''}>${m} month${m > 1 ? 's' : ''}</option>`).join('')}</select></label></header>
  <section>${forecastHtml(forecastRows(99))}
  <p><a class="more" href="#profile">Change your benchmark lifts</a></p>
  ${(() => { const F = forecastFactors(p); return `<p class="muted"><b>What drives it:</b> ${f1(F.years)} years of training gives a base of ${(F.base * 100).toFixed(1)}% a month${p.age ? `; age ${esc(p.age)} counts ${Math.round(F.ageF * 100)}%` : ' (add your age in Profile)'}; ${p.freq || 3} sessions a week counts ${Math.round(F.freqF * 100)}%; your goal counts ${Math.round(F.modeF * 100)}%. Each lift is then slowed the closer it already is to a world-class level for your body weight${p.bw ? '' : ' (add your body weight in Profile to include this)'}, recalculated every month. After 3+ sessions over 3+ weeks your own trend is blended in.</p><p class="muted">It's a motivating estimate, not a promise: sleep, food and consistency move it most.</p>`; })()}</section>`;
  const ids = [...new Set(all.flatMap(s => s.entries.map(e => e.exId)))].filter(exById);
  if (!ids.length) return fc + `<section><h2>Charts</h2><p class="muted">Charts appear after your first logged session.</p></section>`;
  if (!ids.includes(progEx)) progEx = ids[0];
  const ex = exById(progEx);
  const bw = ex.equip === 'bodyweight';
  const h = histFor(all, progEx).map(x => ({ ...x, s: summarize(x) })).filter(x => x.s);
  const useReps = bw && h.every(x => x.s.top === 0);
  const am = useReps ? null : maxState(h, ex.base, bw ? +p.bw || 0 : 0);
  const val = x => useReps ? x.s.maxR : am ? x.s.top : x.s.e1;
  /* Once a single is recorded the chart shows how the heaviest weight has grown, otherwise one estimate per session. */
  const pts = am ? maxSoFar(h).filter(x => x.v > 0).reverse() : h.map(x => ({ date: x.date, v: val(x) }));
  const cur = am ? am.v : val(h[0]);
  const best = Math.max(...h.map(val));
  const old = pts.find(x => daysBetween(x.date, today()) >= 28);
  const now = pts[0] ? pts[0].v : 0;
  const chg = old && old.v > 0 ? (now - old.v) / old.v * 100 : null;
  const unit = useReps ? 'reps' : 'kg';
  const vol = weeklySets(all, exById, today());
  const M = MODES[P().mode];
  return fc + `<section><h2>Exercise history</h2>
  <label>Exercise <select id="progsel">${ids.map(i => `<option value="${esc(i)}"${i === progEx ? ' selected' : ''}>${esc(exById(i).name)}</option>`).join('')}</select></label>
    <div class="stats">
      <div><b>${f1(cur)}<small> ${unit}</small></b><span>${useReps ? 'Best set, last session' : am ? `${am.real ? 'Max' : 'Estimated max'}${bw ? ', added weight' : ''}, ${am.real ? '' : `from ${esc(fmtSet(am.w, am.r, bw))}, `}${am.typed ? 'your benchmark' : esc(niceDate(am.date))}` : 'Estimated max, last session'}</span></div>
      <div><b>${f1(am ? val(h[0]) : best)}<small> ${unit}</small></b><span>${am ? 'Heaviest set, last session' : 'All-time best'}</span></div>
      <div><b>${chg == null ? '–' : (chg >= 0 ? '+' : '') + chg.toFixed(1) + '%'}</b><span>vs 4+ weeks ago</span></div>
    </div>
    <svg id="chart" role="img" aria-label="${esc(ex.name)} over time" data-u="${unit}" data-pts='${esc(JSON.stringify(pts.slice().reverse().map(x => [x.date, +f1(x.v)])))}'></svg>
    <p class="muted">${useReps ? 'Bodyweight only, so progress is shown as your best set.' : am ? `${am.real ? 'This is your real max: a single rep, whatever effort you rated.' : `Estimated, because you did ${esc(fmtSet(am.w, am.r, bw))}, so you can probably lift more than that once. A single rep with more than ${f1(am.w)} kg makes it a real max again.`} The chart shows the heaviest weight you have lifted so far.` : 'No single rep recorded yet, so this is an estimated 1-rep max from your best set and how hard it felt (Epley formula with reps in reserve). Log a set of 1 rep and it becomes your real max.'}</p>
  </section>
  <section><h2>Last sessions</h2>
  <table class="stack"><thead><tr><th>Date</th><th>Sets</th><th>Effort</th><th>${useReps ? 'Best' : am ? 'Heaviest' : 'Est. max'}</th></tr></thead><tbody>
  ${h.slice(0, 10).map(x => `<tr><td>${esc(niceDate(x.date))}</td><td>${x.sets.filter(s => s.r > 0).map(s => esc(setTxt(s, bw))).join(', ')}</td><td>${x.effort}/5</td><td>${f1(val(x))}</td></tr>`).join('')}
  </tbody></table></section>
  <section><h2>Weekly sets per muscle</h2><p class="muted">Target for ${esc(M.label.toLowerCase())}: ${M.vol[0]}–${M.vol[1]}.</p>
  <table><tbody>${MUSCLES.filter(m => m !== 'Jumps').map(m => `<tr><td>${m}</td><td>${vol[m] || 0}</td><td class="muted">${(vol[m] || 0) < M.vol[0] ? 'below' : (vol[m] || 0) > M.vol[1] ? 'above' : 'in range'}</td></tr>`).join('')}</tbody></table></section>`;
}

let ro;
function drawChart() {
  const svg = $('#chart'); if (!svg) return;
  const draw = () => {
    const pts = JSON.parse(svg.dataset.pts);
    const W = svg.clientWidth || 320, H = 220, pl = 40, pr = 12, pt = 14, pb = 28;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    if (pts.length < 2) { svg.innerHTML = `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" class="ax">Log this twice to see a trend</text>`; return; }
    const t0 = parseD(pts[0][0]), t1 = parseD(pts[pts.length - 1][0]);
    const span = Math.max(1, t1 - t0);
    const vs = pts.map(p => p[1]);
    let lo = Math.min(...vs), hi = Math.max(...vs);
    const pad = Math.max(1, (hi - lo) * 0.15); lo = Math.max(0, lo - pad); hi += pad;
    const X = d => pl + (parseD(d) - t0) / span * (W - pl - pr);
    const Y = v => pt + (1 - (v - lo) / (hi - lo)) * (H - pt - pb);
    const ticks = [lo, (lo + hi) / 2, hi];
    const path = pts.map((p, i) => (i ? 'L' : 'M') + X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1)).join('');
    svg.innerHTML = ticks.map(v => `<line x1="${pl}" x2="${W - pr}" y1="${Y(v)}" y2="${Y(v)}" class="grid"/><text x="${pl - 6}" y="${Y(v) + 4}" text-anchor="end" class="ax">${Math.round(v)}</text>`).join('')
      + `<path d="${path}" class="ln"/>` + pts.map(p => `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="3.5" class="pt"><title>${esc(p[0])}: ${p[1]} ${esc(svg.dataset.u)}</title></circle>`).join('')
      + `<text x="${pl}" y="${H - 6}" class="ax">${esc(niceDate(pts[0][0]))}</text><text x="${W - pr}" y="${H - 6}" text-anchor="end" class="ax">${esc(niceDate(pts[pts.length - 1][0]))}</text>`;
  };
  if (ro) ro.disconnect();
  ro = new ResizeObserver(draw); ro.observe(svg);
}

/* ---------- library ---------- */
let libEdit = null, libQ = '';
function v_library() {
  const list = allEx(true).filter(x => !libQ || x.name.toLowerCase().includes(libQ.toLowerCase()));
  const p = P();
  const form = libEdit ? (() => {
    const x = libEdit === 'new' ? { name: '', muscle: 'Chest', equip: 'dumbbell', comp: false } : exById(libEdit);
    return `<section class="band form"><h2>${libEdit === 'new' ? 'New exercise' : 'Edit ' + esc(x.name)}</h2>
    <label>Name <input id="lx-name" value="${esc(x.name)}" required></label>
    <div class="grid2"><label>Muscle <select id="lx-muscle">${MUSCLES.map(m => `<option${m === x.muscle ? ' selected' : ''}>${m}</option>`).join('')}</select></label>
    <label>Equipment <select id="lx-equip">${EQUIP.map(m => `<option${m === x.equip ? ' selected' : ''}>${m}</option>`).join('')}</select></label></div>
    <label class="check"><input type="checkbox" id="lx-comp"${x.comp ? ' checked' : ''}> Compound (works several joints, like squats or rows)</label>
    <label>Smallest weight jump, kg <input id="lx-inc" inputmode="decimal" value="${esc(x.inc || '')}" placeholder="default ${incFor({ ...x, inc: 0 }, p)}"></label>
    <p class="muted">For dumbbells this is the jump in total, for both dumbbells together. For bodyweight it is the jump when you add weight.</p>
    <p class="lbl">Starting estimate (optional)</p>${estInputs(x, 'lx-e')}
    ${x.builtin ? '' : `<div class="grid2"><label>Or estimate from <select id="lx-from"><option value="">No benchmark</option>${BENCHMARKS.map(b => `<option value="${b}"${x.from === b ? ' selected' : ''}>${esc(exById(b)?.name)}</option>`).join('')}</select></label>
    <label>% of that lift's max <input id="lx-pct" inputmode="decimal" value="${esc(x.fromPct || '')}" placeholder="e.g. 40"></label></div>`}
    <div class="row"><button data-act="lx-save">Save</button><button class="ghost" data-act="lx-cancel">Cancel</button>
    ${libEdit !== 'new' ? (x.builtin ? `<button class="ghost" data-act="lx-hide">${x.hidden ? 'Show in lists' : 'Hide from lists'}</button>` : `<button class="ghost danger" data-act="lx-del">Delete</button>`) : ''}</div></section>`;
  })() : '';
  return `<header class="hero slim"><p class="kicker">Exercises</p><h1>${list.length} exercises</h1><button data-act="lx-new">Add your own</button></header>
  ${form}
  <section><input id="libq" type="search" placeholder="Search" value="${esc(libQ)}" autocomplete="off">
  ${MUSCLES.map(m => { const xs = list.filter(x => x.muscle === m); return xs.length ? `<h2>${m}</h2><div class="exlist">${xs.map(x => `<button class="ex${x.hidden ? ' hid' : ''}" data-act="lx-edit" data-id="${esc(x.id)}"><span>${esc(x.name)}${x.builtin ? '' : ' <i class="tag soft">yours</i>'}</span><small>${esc(x.equip)} · ${x.comp ? 'compound' : 'isolation'} · +${incFor(x, p)} kg${x.hidden ? ' · hidden' : ''}</small></button>`).join('')}</div>` : ''; }).join('')}
  </section>`;
}
function saveEx() {
  const name = $('#lx-name').value.trim();
  if (!name) { $('#lx-name').focus(); return; }
  const id = libEdit === 'new' ? 'c-' + uid() : libEdit;
  const base = libEdit === 'new' ? {} : (S.custom[id] || {});
  const inc = parseFloat(String($('#lx-inc').value).replace(',', '.'));
  const fromEl = $('#lx-from');
  const extra = fromEl ? { from: fromEl.value || '', fromPct: parseFloat($('#lx-pct').value) || 0 } : {};
  const v = { ...base, ...extra, id, name, muscle: $('#lx-muscle').value, equip: $('#lx-equip').value, comp: $('#lx-comp').checked, inc: inc > 0 ? inc : 0 };
  put('x_' + id, v);
  const ew = $('#lx-ew')?.value, er = $('#lx-er')?.value;
  const b = v.base || {};
  if (er && !(v.equip === 'bodyweight' ? String(b.w ? b.r : b.maxReps || '') === er && String(b.w || '') === String(ew || '') : String(b.w || '') === ew && String(b.r || '') === er)) setBase(id, ew, er);
  libEdit = null; render();
  toast('Exercise saved.');
}

/* ---------- profile ---------- */
function extraRow(ex) {
  return `<fieldset data-xb="${esc(ex.id)}"><legend>${esc(ex.name)}</legend>${estInputs(ex, 'px-' + ex.id + '-')}<button class="ghost sm" data-act="xb-rm" data-id="${esc(ex.id)}">Remove</button></fieldset>`;
}
function v_profile() {
  const p = P(), first = !S.profile;
  return `<header class="hero slim"><p class="kicker">${first ? 'Welcome' : 'Profile'}</p><h1>${first ? 'Set up your training' : 'Your training settings'}</h1>
  ${first ? '<p class="sub">A few quick answers so the weights fit you. You can change all of this later.</p>' : ''}</header>
  ${storageBanner()}
  <section><h2>Goal</h2><div class="modes">${Object.entries(MODES).map(([k, m]) => `<label class="mode"><input type="radio" name="mode" value="${k}"${p.mode === k ? ' checked' : ''}><span><b>${m.label}</b><small>${m.desc}</small><em>Compounds ${m.comp.rep[0]}–${m.comp.rep[1]} reps · isolation ${m.iso.rep[0]}–${m.iso.rep[1]} · effort ${m.effort[0]}–${m.effort[1]}/5</em></span></label>`).join('')}</div></section>
  <section class="grid2">
    <label>Years of consistent training <input id="pf-years" inputmode="decimal" value="${esc(p.years ?? EXP_YEARS[p.exp] ?? '')}" placeholder="e.g. 2.5"></label>
    <label>Age <input id="pf-age" inputmode="numeric" value="${esc(p.age || '')}" placeholder="optional"></label>
    <label>Strength standards <select id="pf-sex">${[['', 'Not specified'], ['m', 'Male'], ['f', 'Female']].map(([k, l]) => `<option value="${k}"${(p.sex || '') === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
    <label>Sessions per week <select id="pf-freq">${[1, 2, 3, 4, 5, 6, 7].map(n => `<option${+p.freq === n ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
    <label>Smallest barbell jump, kg <select id="pf-inc">${[1, 1.25, 2, 2.5, 5].map(n => `<option${+p.inc === n ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
    <label>Body weight, kg (optional) <input id="pf-bw" inputmode="decimal" value="${esc(p.bw || '')}"></label>
  </section>
  <section><label class="check"><input type="checkbox" id="pf-und"${p.undulate ? ' checked' : ''}> Vary my sessions (undulating periodization)</label>
  <p class="muted">For Build strength and Build muscle, each lift rotates between heavy, moderate and light rep ranges from one session to the next instead of staying in one range. For Performance, whole sessions alternate: a fast one (55–67% of your max, moved fast), then a heavy one (about 80%, sets of 3). You see which one it is when you create a session and can switch it. Varying loads beat keeping them the same for strength in trained lifters (Moesgaard et al. 2022). A 2026 meta-analysis of 29 studies found this works as well as steady progression for strength, power and sprint speed, so pick whichever you enjoy. It's also a good switch when you plateau.</p></section>
  <section><h2>Training split</h2>
    <label>How you split your week <select id="pf-split">${Object.entries(SPLITS).map(([k, x]) => `<option value="${k}"${(p.split || 'none') === k ? ' selected' : ''}>${x.label}</option>`).join('')}</select></label>
    <div id="cdays"${p.split === 'custom' ? '' : ' hidden'}><p class="muted">Name each day and tick the muscles it trains. Days rotate in this order.</p><div id="cday-list" class="ests">${(p.days && p.days.length ? p.days : [null]).map(dayRow).join('')}</div><div class="row"><button class="ghost sm" data-act="cday-add">Add a day</button></div></div>
    <div id="split-note">${splitNote(splitDays(p), +p.freq || 3)}</div>
    <p class="muted">Split and full-body routines give the same strength and muscle gains when weekly sets are equal (Ramos-Campo et al. 2024, 14 studies), so pick what fits your week. The app uses your split to suggest the next day and its exercises, and warns when a muscle hasn't recovered.</p></section>
  <section><h2>Benchmark lifts</h2>
  <p class="muted">Pick one lift you know for each of the 5 areas and enter a 1-rep max (reps = 1) or a recent hard set like 80 kg × 5. A guess is fine. Every other exercise gets its starting weight from these, and your forecast follows them. When you log a benchmark lift with more weight than you entered here, or the same weight for more reps, it updates by itself. Your plans always use its newest session.</p>
  <div class="ests">${CATS.map(c => { const id = benchMap(p)[c.k]; const ex = exById(id); return `<fieldset><legend>${esc(c.label)}</legend>
    <select id="pb-sel-${c.k}" aria-label="${esc(c.label)} lift">${c.opts.filter(exById).map(o => `<option value="${o}"${o === id ? ' selected' : ''}>${esc(exById(o).name)}</option>`).join('')}</select>
    <div id="pb-in-${c.k}">${ex ? estInputs(ex, 'pb-' + c.k + '-') : ''}</div></fieldset>`; }).join('')}</div>
  <h3 class="sp">More benchmarks <span class="muted">optional</span></h3>
  <p class="muted">Add any lift you want tracked and forecast, as many as you like.</p>
  <div class="ests" id="pb-extra">${(p.extraBench || []).map(exById).filter(Boolean).map(extraRow).join('')}</div>
  <label>Add a benchmark <select id="pb-add"><option value="">Choose an exercise…</option>${allEx().map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select></label>
  <p id="pf-err" class="err" role="alert"></p></section>
  <section><p class="muted">Smallest jump means the lightest pair of plates you can add, total. With 1.25 kg plates that is 2.5 kg. Machines, cables and dumbbells have their own defaults you can change per exercise.</p>
  <div class="row"><button class="big" data-act="pf-save">${first ? 'Save and start' : 'Save'}</button></div></section>
  <details class="how"><summary>How the suggestions work</summary>
  <ul>
    <li><b>Double progression.</b> Each goal has a rep range. You add reps at the same weight until every working set reaches the top of the range, then the weight goes up by your smallest jump and you work back up.</li>
    <li><b>Effort 1–5 is reps in reserve.</b> 1 is 5+ reps left, 3 is about 2 left, 5 is failure. Easy sessions progress faster, all-out sessions hold, and missed reps at max effort drop the weight slightly.</li>
    <li><b>Your max.</b> A set of 1 rep sets your real max, whatever effort you rated. If you then do 2 or more reps with the same or a higher weight, your max is estimated from that set until you record a heavier single. Without any single it is estimated from your best set plus reps in reserve (Epley). Plans use the real max if the single is from the last 8 weeks, otherwise the estimate from recent sets.</li>
    <li><b>Time between sessions.</b> Under 48 hours: no progression. In Performance mode, if the last session with a lift was rated 4 or 5, the next one within 72 hours has one set fewer and no progression. 11–21 days: hold. 3–6 weeks: about 90%. 6–13 weeks: about 85% and one set fewer. Longer: restart around 75%.</li>
    <li><b>Deloads.</b> Suggested on a schedule (every ${EXP.beginner.deloadWeeks}/${EXP.intermediate.deloadWeeks}/${EXP.advanced.deloadWeeks} weeks for under 1 / 1–3 / 3+ years), when effort averages 4.2+ for two weeks, or when 2+ lifts drop 5% at hard effort. A deload halves the sets and takes off about 10%.</li>
    <li><b>Plateaus.</b> No gain over four hard sessions on one exercise resets it about 10% to build back up.</li>
    <li><b>Feeling rough</b> trims one set and about 5% of the load.</li>
  </ul>
  <h3 class="sp">What the research says, per goal</h3>
  <p class="muted">Sets, reps, load, effort and exercise order follow the ACSM Position Stand on resistance training (Currier et al., Medicine &amp; Science in Sports &amp; Exercise, 2026), an overview of 137 systematic reviews.</p>
  <ul>${Object.values(MODES).map(m => `<li><b>${m.label}.</b> ${m.acsm}</li>`).join('')}
  <li><b>All goals.</b> Training to failure isn't needed, so plans target 2–3 reps left (effort 2–3). At least 2 sets per exercise and 2 sessions a week.</li>
  <li><b>Steady vs varied loads.</b> A 2026 meta-analysis (Zhang et al., Frontiers in Public Health, 29 studies) found linear and undulating periodization give the same gains in squat and bench strength, power and sprint speed, for trained and untrained people, men and women. So the default steady progression and the optional "Vary my sessions" mode are equally valid. Its tip that a plateaued lifter can switch to undulating loads is built into the plateau advice.</li>
  <li><b>Training split.</b> Split and full-body routines give the same gains when weekly sets are equal (Ramos-Campo et al., J Strength Cond Res 2024, 14 studies). The split decides how often each muscle is trained: twice a week beats once for muscle (Schoenfeld et al., Sports Med 2016) and more often helps strength with diminishing returns (Pelland et al. 2024). The app suggests the next day, warns when a muscle was trained under 48 h ago (72 h after a hard session in Performance mode), and flags splits that train a muscle less than twice a week. The suggested next session is the next day of your split on the first date all its muscles have had about 48 h (72 h after 6+ sets for a muscle, or after a session rated 4–5 in Performance mode). So a push/pull/legs lifter can often train the next day, while full body needs a day off in between.</li>
  <li><b>Other training.</b> Sport and cardio, logged by hand or imported from Apple Health, count toward recovery: each sport loads muscles by a rough profile (padel: mostly legs, some shoulder), 15 minutes of full involvement counting as one set. Jump-heavy sports rated 4–5 count as a hard session for the legs (72 h), like high-intensity plyometrics, because jump height and speed take longer to recover after them. Same-session cardio blunts explosive gains while 3+ h apart does not (Schumann et al., Sports Med 2021). These loads are estimates, not measurements.</li>
  <li><b>Body map.</b> Each session leaves sets × effort of fatigue on the muscles it trained, fading over that muscle's recovery time (about 48 h, 72 h after 6+ sets or a hard session, 24 h for core and calves). Compound lifts count half for their helper muscle, like triceps on bench press. Red means a lot of fatigue left, yellow some, green recovered. This is a rule of thumb built on the recovery studies above, not a measured value.</li>
  <li><b>Jumps and plyometrics.</b> Two kinds: max jumps and throws (single all-out reps with 30–60 s to reset between them) and plyometrics (short sets of quick rebounds, dosed by intensity). Low volumes work as well as high ones: about 42 jumps a session matched about 160, and 2 sessions a week matched more (Ramirez-Campillo et al., J Sports Sci Med 2020). So the plan keeps the dose small, eases off after a hard session, and puts jumps first in the session. Jumps count toward leg recovery; high-intensity plyometrics count as a hard session (72 h). Combining jumps with heavy lifting matched jumps alone for jump and sprint and added more strength (Wang et al., Front Physiol 2023).</li>
  <li><b>Sets per movement (Performance mode).</b> Sets are planned per movement, not per exercise: about 5 each for push, pull, squat and hinge in a session. A lift counts 1 set for its main movement and half a set for one it also trains, so front squats count half for hinge and power cleans half for squat. This is the direct = 1, indirect = 0.5 counting that best explained results in a meta-analysis of 67 studies (Pelland et al., Sports Medicine 2026). Within one session, extra sets stopped adding a detectable strength benefit at about 2 direct sets of a lift, or roughly 3.5 fractional sets (Remmert et al., preprint 2025). Counting per movement and the target of 5 are the app's own choices; the studies counted per muscle or lift and measured strength and size, not power.</li>
  <li><b>Performance mode extras.</b> Sets end when reps slow down, because letting speed drop within a set made jump and sprint gains smaller (Jukic et al., Sports Medicine 2023). After a session rated 4–5 the next one waits 72 hours to progress, because jump height and bar speed were still 5–7% down at 48 hours after fatiguing sets (Pareja-Blanco et al., Sports 2019). "Vary my sessions" adds a heavy day, because periodized plans gave more 1RM strength than unvaried ones, especially in trained lifters (Moesgaard et al., Sports Medicine 2022). Bodyweight lifts like pull-ups and dips count your body weight plus any added kg as the load: fast days are body weight only (55–67% of max is usually less than your body weight), and heavy days add weight so the total is about 80% of your max.</li></ul>
  <h3 class="sp">Where the app goes beyond the research</h3>
  <p class="muted">Neither paper tests rules for when to add weight from one session to the next. Session-to-session progression (including raising your estimated max one step after two easy heavy days at the limit), effort-based weight changes, deloads, time-off adjustments, rest times, benchmark ratios and the forecast are common coaching practice, not ACSM recommendations. The paper also found periodization and rest times made little consistent difference.</p>
  <p class="muted">A guide, not medical advice. Stop if something hurts.</p></details>
  <details class="how"><summary>Backup and restore</summary>
  <p class="muted">${syncMode === 'local' ? 'Right now your data is only in this browser. ' : 'Your data is private to your account. '}Copy a backup now and then, and paste it here to restore.</p>
  <div class="row"><button class="ghost" data-act="copy">Copy backup</button></div>
  <textarea id="imp" rows="4" placeholder="Paste a backup here"></textarea>
  <div class="row"><button class="ghost" data-act="import">Restore from pasted backup</button></div></details>${HOSTED ? `
  <details class="how"><summary>Account</summary>
  ${syncMode === 'local' ? '<p class="muted">Not signed in.</p><div class="row"><button data-act="signin">Sign in</button></div>' : '<p class="muted">Signed in. Signing out removes your data from this device; it stays in your account.</p><div class="row"><button class="ghost" data-act="signout">Sign out</button></div>'}</details>` : ''}`;
}

/* ---------- events ---------- */
const confirmOnce = {};
function twoTap(btn, key, label) {
  if (confirmOnce[key] && Date.now() - confirmOnce[key] < 4000) { delete confirmOnce[key]; return true; }
  confirmOnce[key] = Date.now(); btn.textContent = label; return false;
}

document.addEventListener('click', e => {
  const g = e.target.closest('[data-go]');
  if (g) { go(g.dataset.go); return; }
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const a = b.dataset.act, i = +b.dataset.i, D = S.draft;
  switch (a) {
    case 'dl-start': put('meta', { ...S.meta, deloadFrom: today(), deloadUntil: addDays(today(), 6) }); render(); toast('Deload week started. Plans are lighter until next week.'); break;
    case 'dl-snooze': put('meta', { ...S.meta, snoozeUntil: addDays(today(), 7) }); render(); break;
    case 'dl-end': put('meta', { ...S.meta, deloadUntil: addDays(today(), -1) }); render(); break;
    case 'repeat': { const s = S.sessions[b.dataset.id]; pick.ids = s.entries.map(x => x.exId).filter(exById); render(); break; }
    case 'pick': { const id = b.dataset.id; pick.ids = pick.ids.includes(id) ? pick.ids.filter(x => x !== id) : [...pick.ids, id]; const y = scrollY; render(); scrollTo(0, y); break; }
    case 'unpick': pick.ids = pick.ids.filter(x => x !== b.dataset.id); render(); break;
    case 'up': if (i > 0) { const ids = pick.ids; [ids[i - 1], ids[i]] = [ids[i], ids[i - 1]]; render(); } break;
    case 'muscle': pick.m = b.dataset.m; render(); break;
    case 'day': pick.day = i; keep(render); break;
    case 'act-new': actForm = true; keep(render); break;
    case 'act-cancel': actForm = false; keep(render); break;
    case 'act-save': {
      const min = parseInt($('#af-min').value, 10);
      if (!(min > 0 && min < 1000)) { toast('Enter the minutes.'); break; }
      addActs([{ date: $('#af-date').value || today(), sport: $('#af-sport').value, min, effort: +$('#af-eff').value, source: 'manual' }]);
      actForm = false; keep(render); toast('Activity saved. It counts toward your recovery now.'); break;
    }
    case 'act-eff': { const a = S.acts[b.dataset.id]; if (a) { put('a_' + a.id, { ...a, effort: +b.dataset.n }); keep(render); } break; }
    case 'act-rm': if (twoTap(b, 'arm' + b.dataset.id, 'Sure?')) { put('a_' + b.dataset.id, null); keep(render); } break;
    case 'hk-import': { importHealthText($('#hk-text').value); keep(render); break; }
    case 'hk-keep': hkResolve(b.dataset.k, true); keep(render); toast('Saved. It counts toward your recovery now.'); break;
    case 'hk-drop': hkResolve(b.dataset.k, false); keep(render); break;
    case 'hk-eff': put('meta', { ...S.meta, hkInbox: hkInbox().map(x => x.key === b.dataset.k ? { ...x, effort: +b.dataset.n, effSet: true } : x) }); keep(render); break;
    case 'st-on': trainlogAccount.stravaConnect(); break;
    case 'st-sync': syncStrava(true); break;
    case 'st-off': if (twoTap(b, 'stoff', 'Tap again to disconnect Strava')) trainlogAccount.strava('disconnect').then(() => { stravaOn = false; keep(render); toast('Strava disconnected.'); }); break;
    case 'copy-t': navigator.clipboard.writeText(b.dataset.t).then(() => toast('Copied.'), () => toast('Copy blocked. Select the text and copy it.')); break;
    case 'hk-tok': if (hkToken) navigator.clipboard.writeText(hkToken).then(() => toast('Key copied.'), () => toast('Copy blocked. Select the key and copy it.')); break;
    case 'hk-newtok': if (twoTap(b, 'nt', 'Tap again: the old key stops working')) loadHkToken(true); break;
    case 'bm': { const m = b.dataset.m, st = muscleStatus(loadSessions(), exAny, P(), today()); $('#bm-info').textContent = bmInfo(m, st[m]); document.querySelectorAll('.bm-m').forEach(g => g.classList.toggle('sel', g.dataset.m === m)); break; }
    case 'dayfill': { const di = pick.day ?? nextUp().idx; const add = dayExercises(di).filter(id => !pick.ids.includes(id)); pick.ids = [...pick.ids, ...add]; keep(render); toast(add.length ? `Added ${add.length} exercise${add.length > 1 ? 's' : ''}. Remove or add any you like.` : 'Those are already picked.'); break; }
    case 'cday-add': $('#cday-list').insertAdjacentHTML('beforeend', dayRow()); updSplitNote(); break;
    case 'cday-rm': b.closest('fieldset').remove(); updSplitNote(); break;
    case 'zone': pick.zone = +b.dataset.k; keep(render); break;
    case 'vary-on': put('profile', { ...P(), undulate: true }); pick.zone = null; keep(render); toast('Done. The app now alternates fast and heavy sessions.'); break;
    case 'ready': pick.readiness = b.dataset.k; b.parentNode.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); break;
    case 'newex': libEdit = 'new'; break;
    case 'plan': buildPlan(); break;
    case 'tick': {
      const s = D.entries[i].sets[+b.dataset.j];
      if (s.r === '' || s.r == null) s.r = D.entries[i].sug ? D.entries[i].sug.reps : '';
      if (s.w === '' && D.entries[i].sug && D.entries[i].sug.weight != null) s.w = D.entries[i].sug.weight;
      s.done = !s.done;
      const tr = b.closest('tr'); tr.classList.toggle('done', s.done);
      tr.querySelector('[data-f=r]').value = s.r; tr.querySelector('[data-f=w]').value = s.w;
      saveDraft(); break;
    }
    case 'addset': { const en = D.entries[i]; const l = en.sets[en.sets.length - 1] || { w: '' }; en.sets.push({ w: l.w, r: '', done: false }); keep(render); saveDraft(); break; }
    case 'delset': D.entries[i].sets.pop(); keep(render); saveDraft(); break;
    case 'rm': D.entries.splice(i, 1); keep(render); saveDraft(); break;
    case 'eff': D.entries[i].effort = +b.dataset.n; b.parentNode.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); saveDraft(); break;
    case 'est': {
      const en = D.entries[i];
      const ok = setBase(en.exId, $('#e' + i + 'w')?.value, $('#e' + i + 'r')?.value);
      if (!ok) { toast('Enter a weight and reps (1–20), or max reps for bodyweight.'); break; }
      const ne = entryFor(en.exId, Object.values(S.sessions), P(), today(), D.zone, en.share);
      en.sug = ne.sug; en.zone = ne.zone;
      if (!en.sets.some(s => s.done)) en.sets = ne.sets;
      else en.sets.forEach(s => { if (!s.done) s.w = ne.sug.weight; });
      saveDraft(); keep(render); toast('Plan updated from your estimate.');
      break;
    }
    case 'finish': finishSession(); break;
    case 'past': startPast(); break;
    case 'db-per': if (twoTap(b, 'dbper', 'Tap again: doubles every logged dumbbell weight')) { dbConvert(); put('meta', { ...S.meta, dbUnit: 'doubled' }); const up = benchTxt(syncBench()); keep(render); toast('Done. Past dumbbell weights are now totals of both dumbbells.' + up); } break;
    case 'db-total': { put('meta', { ...S.meta, dbUnit: 'total' }); const up = benchTxt(syncBench()); keep(render); if (up) toast(up.trim()); break; }
    case 'discard': if (twoTap(b, 'discard', 'Tap again to discard')) { put('draft', null); go('home'); } break;
    case 'edit': {
      const s = S.sessions[b.dataset.id];
      if (S.draft && S.draft.stage === 'log' && !S.draft.editId) { toast('Finish or discard your current session first.'); break; }
      put('draft', { stage: 'log', editId: s.id, date: s.date, readiness: s.readiness, deload: s.deload, ...(s.zone != null ? { zone: s.zone } : {}), entries: s.entries.map(e => ({ exId: e.exId, sug: null, zone: e.zone ?? null, effort: e.effort, note: e.note || '', sets: e.sets.map(x => ({ ...x, done: true })) })) });
      go('train'); break;
    }
    case 'del': if (twoTap(b, 'del' + b.dataset.id, 'Tap again to delete')) { put('s_' + b.dataset.id, null); syncBench(); render(); toast('Session deleted.'); } break;
    case 'lx-new': libEdit = 'new'; render(); scrollTo(0, 0); break;
    case 'lx-edit': libEdit = b.dataset.id; render(); scrollTo(0, 0); break;
    case 'lx-cancel': libEdit = null; render(); break;
    case 'lx-save': saveEx(); break;
    case 'lx-hide': { const x = exById(libEdit); put('x_' + libEdit, { ...(S.custom[libEdit] || { id: libEdit }), hidden: !x.hidden }); libEdit = null; render(); break; }
    case 'lx-del': if (twoTap(b, 'lxdel', 'Tap again to delete')) { put('x_' + libEdit, null); libEdit = null; render(); } break;
    case 'pf-save': {
      const m = document.querySelector('input[name=mode]:checked');
      const bw = parseFloat(String($('#pf-bw').value).replace(',', '.'));
      const was = S.profile;
      const sessions = Object.values(S.sessions);
      const saveIn = (id, pre) => {
        const ex = exById(id); if (!ex) return;
        const w = $('#' + pre + 'w')?.value, rr = $('#' + pre + 'r')?.value;
        const b = ex.base || {};
        const same = ex.equip === 'bodyweight' ? String(b.w ? b.r : b.maxReps || '') === rr && String(b.w || '') === String(w || '') : String(b.w || '') === w && String(b.r || '') === rr;
        if (!same && rr) setBase(id, w, rr);
      };
      const bench = {};
      for (const c of CATS) { bench[c.k] = $('#pb-sel-' + c.k).value; saveIn(bench[c.k], 'pb-' + c.k + '-'); }
      const extraBench = [...document.querySelectorAll('[data-xb]')].map(f => f.dataset.xb).filter(id => !Object.values(bench).includes(id));
      extraBench.forEach(id => saveIn(id, 'px-' + id + '-'));
      const raw = benchFor(sessions, { ...P(), bw: parseFloat(String($('#pf-bw').value).replace(',', '.')) || 0 });
      const miss = CATS.filter(c => !raw(bench[c.k]));
      if (miss.length) {
        const e = $('#pf-err'); e.textContent = `Enter a max or a recent hard set for: ${miss.map(c => c.label.toLowerCase()).join(', ')}. A rough guess is fine.`;
        e.scrollIntoView({ behavior: 'smooth', block: 'center' }); break;
      }
      const yrs = parseFloat(String($('#pf-years').value).replace(',', '.'));
      const years = yrs >= 0 ? yrs : 2;
      const age = parseInt($('#pf-age').value, 10);
      put('profile', { ...(S.profile || {}), mode: m ? m.value : 'hypertrophy', exp: years < 1 ? 'beginner' : years < 3 ? 'intermediate' : 'advanced', years, age: age > 0 ? age : null, sex: $('#pf-sex').value, bench, extraBench, undulate: $('#pf-und').checked, split: $('#pf-split').value, days: $('#pf-split').value === 'custom' ? readCustomDays() : (S.profile || {}).days, freq: +$('#pf-freq').value, inc: +$('#pf-inc').value, bw: bw > 0 ? bw : null });
      toast((was ? 'Saved. New plans use these settings.' : 'All set. Start your first session.') + benchTxt(syncBench()));
      go('home'); break;
    }
    case 'xb-rm': b.closest('fieldset').remove(); break;
    case 'signin': if (window.trainlogAccount) trainlogAccount.show(); break;
    case 'signout': if (twoTap(b, 'so', 'Tap again to sign out')) trainlogAccount.signOut(); break;
    case 'copy': {
      const data = JSON.stringify({ app: 'trainlog', v: 1, profile: S.profile, meta: S.meta, sessions: S.sessions, custom: S.custom, acts: S.acts });
      navigator.clipboard.writeText(data).then(() => toast('Backup copied. Paste it into a note or file.'), () => { const ta = $('#imp') || $('#bk-out'); ta.hidden = false; ta.value = data; ta.select(); toast('Copy blocked here. The backup is in the box below; copy it from there.'); });
      break;
    }
    case 'import': {
      try {
        const d = JSON.parse($('#imp').value);
        if (d.app !== 'trainlog') throw 0;
        if (!twoTap(b, 'imp', 'Tap again: this merges the backup into your data')) break;
        if (d.profile) put('profile', d.profile);
        if (d.meta) put('meta', d.meta);
        for (const k in d.sessions || {}) put('s_' + k, d.sessions[k]);
        for (const k in d.custom || {}) put('x_' + k, d.custom[k]);
        for (const k in d.acts || {}) put('a_' + k, d.acts[k]);
        toast('Backup restored.'); go('home');
      } catch (er) { toast('That does not look like a backup from this app.'); }
      break;
    }
  }
});

function keep(fn) { const y = scrollY; fn(); scrollTo(0, y); }

document.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'q') { pick.q = t.value; const pos = t.selectionStart; render(); const n = $('#q'); n.focus(); n.setSelectionRange(pos, pos); return; }
  if (t.id === 'libq') { libQ = t.value; const pos = t.selectionStart; render(); const n = $('#libq'); n.focus(); n.setSelectionRange(pos, pos); return; }
  const D = S.draft;
  if (!D || t.dataset.i == null) return;
  const en = D.entries[+t.dataset.i];
  if (t.dataset.f === 'note') en.note = t.value;
  else if (t.dataset.f === 'w' || t.dataset.f === 'r') en.sets[+t.dataset.j][t.dataset.f] = t.value;
  saveDraft();
});

document.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'dlchk') pick.deload = t.checked;
  if (t.id === 'ordchk') pick.order = t.checked;
  if (t.dataset.hk) { put('meta', { ...S.meta, hkInbox: hkInbox().map(x => x.key === t.dataset.hk ? { ...x, sport: t.value } : x) }); return; }
  if (t.id === 'hk-min' || t.id === 'hk-rate') { const v = parseFloat(t.value); if (v >= 0 && v < 1000) put('meta', { ...S.meta, hkCfg: { ...((S.meta && S.meta.hkCfg) || {}), [t.id === 'hk-min' ? 'minMin' : 'minRate']: v } }); return; }
  if (t.dataset.aid && S.acts[t.dataset.aid]) { put('a_' + t.dataset.aid, { ...S.acts[t.dataset.aid], sport: t.value }); keep(render); return; }
  if (t.id === 'pf-split' || t.id === 'pf-freq' || t.closest?.('.cday')) updSplitNote();
  if (t.id === 'd-date' && S.draft) { S.draft.date = t.value || today(); saveDraft(); }
  if (t.id === 'progsel') { progEx = t.value; keep(render); }
  if (t.id === 'fc-h') { put('profile', { ...P(), horizon: +t.value }); keep(render); }
  const cm = t.id.match(/^pb-sel-(\w+)$/);
  if (cm) { const ex = exById(t.value); $('#pb-in-' + cm[1]).innerHTML = estInputs(ex, 'pb-' + cm[1] + '-'); }
  if (t.id === 'pb-add' && t.value) {
    const ex = exById(t.value); t.value = '';
    if (!ex || document.querySelector(`[data-xb="${ex.id}"]`)) return;
    $('#pb-extra').insertAdjacentHTML('beforeend', extraRow(ex));
  }
  if (t.id === 'addex' && t.value && S.draft) {
    S.draft.entries.push(S.draft.past ? pastEntry(t.value) : addedEntry(t.value));
    saveDraft(); keep(render);
  }
});

checkHashImport();
booted = true;
render();
}
