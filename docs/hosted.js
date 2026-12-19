/* Hosted version: gives the app the same small document-store API it uses on claude.ai,
   backed by Supabase (sign-in + one private table). Writes go to an outbox on this device
   first, so the app works offline and catches up when the connection is back. */
(function () {
  const C = window.TRAINLOG_CONFIG;
  /* Coming back from Strava's sign-in: take the code out of the address before anything else reads it. */
  const qs = new URLSearchParams(location.search);
  const stravaReturn = qs.get('state') === 'strava' ? { code: qs.get('code'), error: qs.get('error'), scope: qs.get('scope') || '' } : null;
  if (stravaReturn) history.replaceState(null, '', location.pathname + '#home');
  const sb = supabase.createClient(C.url, C.key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  const OUT = 'trainlog-outbox';
  let outbox = {};
  try { outbox = JSON.parse(localStorage.getItem(OUT) || '{}'); } catch (e) { }
  const saveOut = () => { try { localStorage.setItem(OUT, JSON.stringify(outbox)); } catch (e) { } };
  let userId = null, flushing = false, listener = null, remote = null;

  async function flush() {
    if (flushing || !userId) return;
    flushing = true;
    try {
      let ids;
      while ((ids = Object.keys(outbox)).length) for (const id of ids) {
        const w = outbox[id];
        const r = w.del
          ? await sb.from('docs').delete().eq('user_id', userId).eq('id', id)
          : await sb.from('docs').upsert({ user_id: userId, id, data: w.data, updated_at: new Date().toISOString() });
        if (r.error) throw r.error;
        if (outbox[id] === w) { delete outbox[id]; saveOut(); }
        if (remote) { if (w.del) delete remote[id]; else remote[id] = w.data; }
      }
    } catch (e) { /* offline or signed out: try again later */ }
    flushing = false;
    if (Object.keys(outbox).length) setTimeout(flush, 15000);
  }

  function snapshot() {
    const all = Object.assign({}, remote);
    for (const id in outbox) { if (outbox[id].del) delete all[id]; else all[id] = outbox[id].data; }
    const docs = Object.keys(all).map(id => ({ id, data: () => all[id] }));
    return { docs, empty: docs.length === 0, metadata: { fromCache: false, hasPendingWrites: Object.keys(outbox).length > 0 } };
  }

  async function pull() {
    if (!userId || !listener) return false;
    const rows = [];
    for (let from = 0; ; from += 1000) {
      const r = await sb.from('docs').select('id,data').eq('user_id', userId).range(from, from + 999);
      if (r.error) return false;
      rows.push(...r.data);
      if (r.data.length < 1000) break;
    }
    remote = {};
    for (const row of rows) remote[row.id] = row.data;
    listener(snapshot());
    return true;
  }

  const collection = {
    doc: id => ({
      set: v => { outbox[id] = { data: v }; saveOut(); flush(); return Promise.resolve(); },
      delete: () => { outbox[id] = { del: true }; saveOut(); flush(); return Promise.resolve(); }
    }),
    onSnapshot(fn) {
      listener = fn;
      /* First load: keep trying until the account answers (offline start shows "not reachable yet"). */
      (async function first() { if (!(await pull())) setTimeout(first, 8000); else flush(); })();
      const refresh = () => { if (document.visibilityState === 'visible' && remote && !Object.keys(outbox).length) pull(); };
      document.addEventListener('visibilitychange', refresh);
      addEventListener('online', () => { flush(); refresh(); });
      setInterval(refresh, 60000);
      return () => { listener = null; };
    }
  };

  /* Signed-in user: read from the stored session, so it works offline too. */
  const ready = sb.auth.getSession().then(r => { const s = r.data && r.data.session; userId = s ? s.user.id : null; return s; });

  window.claude = {
    use: async what => {
      await ready;
      if (what === 'db') return userId ? { collection: () => collection } : null;
      if (what === 'user') return userId ? { id: async () => userId } : null;
      return null;
    }
  };

  /* ---------- sign-in screen ---------- */
  const whenDom = fn => document.readyState === 'loading' ? addEventListener('DOMContentLoaded', fn) : fn();
  function show(mode) {
    mode = mode || 'in';
    let el = document.getElementById('auth');
    if (!el) { el = document.createElement('div'); el.id = 'auth'; document.body.appendChild(el); }
    const up = mode === 'up';
    el.innerHTML = `<div class="auth-card" role="dialog" aria-modal="true" aria-labelledby="auth-h">
      <h2 id="auth-h">${up ? 'Create your account' : 'Sign in'}</h2>
      <p class="muted">${up ? 'Your training data is stored privately in your account, so it is safe and the same on all your devices.' : 'Sign in to save your training to your account.'}</p>
      <form id="auth-f">
        <label>Email<input id="auth-e" type="email" autocomplete="email" required></label>
        <label>Password<input id="auth-p" type="password" autocomplete="${up ? 'new-password' : 'current-password'}" minlength="8" required></label>
        <p id="auth-msg" class="muted" role="status"></p>
        <div class="row"><button type="submit">${up ? 'Create account' : 'Sign in'}</button>
        <button type="button" class="ghost" id="auth-x">Not now</button></div>
      </form>
      <p class="muted small">${up ? 'Already have an account? <a href="#" id="auth-sw">Sign in</a>' : 'New here? <a href="#" id="auth-sw">Create an account</a> · <a href="#" id="auth-fg">Forgot password</a>'}</p>
    </div>`;
    el.hidden = false;
    const msg = t => { document.getElementById('auth-msg').textContent = t; };
    document.getElementById('auth-sw').addEventListener('click', e => { e.preventDefault(); show(up ? 'in' : 'up'); });
    document.getElementById('auth-x').addEventListener('click', () => { el.hidden = true; });
    const fg = document.getElementById('auth-fg');
    if (fg) fg.addEventListener('click', async e => {
      e.preventDefault();
      const email = document.getElementById('auth-e').value.trim();
      if (!email) return msg('Enter your email first.');
      const r = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
      msg(r.error ? r.error.message : 'Check your email for a link to set a new password.');
    });
    document.getElementById('auth-f').addEventListener('submit', async e => {
      e.preventDefault();
      const email = document.getElementById('auth-e').value.trim(), password = document.getElementById('auth-p').value;
      msg(up ? 'Creating your account…' : 'Signing in…');
      const r = up
        ? await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } })
        : await sb.auth.signInWithPassword({ email, password });
      if (r.error) return msg(r.error.message === 'Invalid login credentials' ? 'Email or password is wrong.' : r.error.message);
      if (up && !r.data.session) return msg('Almost done: open the link in the email we just sent, then come back here and sign in.');
      location.reload();
    });
    setTimeout(() => document.getElementById('auth-e').focus(), 0);
  }
  async function signOut() {
    if (Object.keys(outbox).length) await flush();
    await sb.auth.signOut();
    try { localStorage.removeItem('trainlog-v1'); localStorage.removeItem('trainlog-v1-dirty'); localStorage.removeItem(OUT); } catch (e) { }
    location.reload();
  }
  function setPassword() {
    let el = document.getElementById('auth');
    if (!el) { el = document.createElement('div'); el.id = 'auth'; document.body.appendChild(el); }
    el.innerHTML = `<div class="auth-card" role="dialog" aria-modal="true" aria-labelledby="auth-h">
      <h2 id="auth-h">Set a new password</h2>
      <form id="auth-f"><label>New password<input id="auth-p" type="password" autocomplete="new-password" minlength="8" required></label>
      <p id="auth-msg" class="muted" role="status"></p><div class="row"><button type="submit">Save password</button></div></form></div>`;
    el.hidden = false;
    document.getElementById('auth-f').addEventListener('submit', async e => {
      e.preventDefault();
      const r = await sb.auth.updateUser({ password: document.getElementById('auth-p').value });
      if (r.error) { document.getElementById('auth-msg').textContent = r.error.message; return; }
      location.replace(location.origin + location.pathname);
    });
  }
  sb.auth.onAuthStateChange(ev => { if (ev === 'PASSWORD_RECOVERY') whenDom(setPassword); });

  /* Apple Health: the Shortcut posts workouts with a private key into hk_inbox; the app picks them up here. */
  async function healthToken(fresh) {
    if (!userId) throw new Error('signed out');
    if (!fresh) {
      const r = await sb.from('hk_tokens').select('token').eq('user_id', userId).maybeSingle();
      if (r.error) throw r.error;
      if (r.data) return r.data.token;
    }
    const b = crypto.getRandomValues(new Uint8Array(16));
    const token = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
    const w = await sb.from('hk_tokens').upsert({ user_id: userId, token }, { onConflict: 'user_id' });
    if (w.error) throw w.error;
    return token;
  }
  async function healthInbox() {
    if (!userId) return [];
    const r = await sb.from('hk_inbox').select('id,text').eq('user_id', userId).order('id');
    if (r.error || !r.data.length) return [];
    await sb.from('hk_inbox').delete().in('id', r.data.map(x => x.id));
    return r.data.map(x => x.text);
  }

  /* Strava runs through the "strava" Edge Function, which keeps the client secret and tokens. */
  async function strava(action, extra) {
    const r = await sb.functions.invoke('strava', { body: { action, ...(extra || {}) } });
    if (r.error) {
      let msg = r.error.message, status = 0;
      try {
        const res = r.error.context; status = res.status || 0;
        const t = await res.text();
        try { const b = JSON.parse(t); msg = b.error || b.message || b.msg || t; } catch (e) { if (t) msg = t; }
      } catch (e) { }
      if (status === 404) msg = 'the "strava" function was not found in Supabase (' + msg + ')';
      else if (status === 401 && !/signed in/i.test(msg)) msg = 'Supabase blocked the call: turn off "Verify JWT" for the strava function (' + msg + ')';
      throw new Error((status ? status + ': ' : '') + msg);
    }
    return r.data;
  }
  function stravaConnect() {
    const back = location.origin + location.pathname;
    location.href = 'https://www.strava.com/oauth/authorize?client_id=' + encodeURIComponent(C.stravaClientId) +
      '&response_type=code&approval_prompt=auto&scope=activity:read_all&state=strava&redirect_uri=' + encodeURIComponent(back);
  }
  if (stravaReturn) ready.then(async s => {
    const note = t => whenDom(() => { const el = document.getElementById('toast'); if (el) { el.textContent = t; el.classList.add('on'); setTimeout(() => el.classList.remove('on'), 5000); } });
    if (!s) return note('Sign in first, then connect Strava again.');
    if (stravaReturn.error || !stravaReturn.code) return note('Strava was not connected.');
    if (!/activity:read/.test(stravaReturn.scope)) return note('Strava was connected without access to activities. Connect again and leave "View data about your activities" ticked.');
    try {
      await strava('connect', { code: stravaReturn.code });
      try { localStorage.removeItem('trainlog-v1-strava-t'); } catch (e) { }
      location.reload();
    } catch (e) { note('Could not connect Strava: ' + e.message); }
  });

  window.trainlogAccount = {
    show, signOut, healthToken, healthInbox, strava, stravaConnect,
    email: async () => { const s = await ready; return s ? s.user.email : null; },
    signedIn: () => !!userId
  };

  ready.then(s => { if (s) { try { localStorage.setItem('trainlog-acct', '1'); } catch (e) { } } else whenDom(() => show(localStorage.getItem('trainlog-v1') || localStorage.getItem('trainlog-acct') ? 'in' : 'up')); });

  if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js'));
})();
