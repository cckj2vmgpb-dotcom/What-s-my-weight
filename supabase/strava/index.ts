// Supabase Edge Function "strava": connects a Strava account and returns recent activities.
// The Strava client secret lives only here, as a Supabase secret. Tokens are stored in strava_tokens,
// which only this function (service role) can read.
import { createClient } from 'jsr:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

async function stravaToken(params: Record<string, string>) {
  const r = await fetch('https://www.strava.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: Deno.env.get('STRAVA_CLIENT_ID'),
      client_secret: Deno.env.get('STRAVA_CLIENT_SECRET'),
      ...params,
    }),
  });
  const d = await r.json();
  if (!r.ok) throw new Error(d.message || 'Strava refused the request');
  return d;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: u, error: ue } = await admin.auth.getUser(jwt);
    if (ue || !u?.user) return json({ error: 'Not signed in' }, 401);
    const uid = u.user.id;
    const body = await req.json().catch(() => ({}));

    if (body.action === 'connect') {
      const t = await stravaToken({ code: String(body.code || ''), grant_type: 'authorization_code' });
      const { error } = await admin.from('strava_tokens').upsert({
        user_id: uid, athlete_id: t.athlete?.id ?? null, access_token: t.access_token,
        refresh_token: t.refresh_token, expires_at: t.expires_at,
      });
      if (error) throw error;
      return json({ ok: true, name: t.athlete ? `${t.athlete.firstname ?? ''} ${t.athlete.lastname ?? ''}`.trim() : '' });
    }

    const { data: row } = await admin.from('strava_tokens').select('*').eq('user_id', uid).maybeSingle();

    if (body.action === 'status') return json({ connected: !!row });

    if (body.action === 'disconnect') {
      if (row) {
        await fetch('https://www.strava.com/oauth/deauthorize', {
          method: 'POST', headers: { Authorization: `Bearer ${row.access_token}` },
        }).catch(() => {});
        await admin.from('strava_tokens').delete().eq('user_id', uid);
      }
      return json({ ok: true });
    }

    if (body.action === 'sync') {
      if (!row) return json({ connected: false, acts: [] });
      let access = row.access_token;
      if (row.expires_at < Date.now() / 1000 + 120) {
        const t = await stravaToken({ refresh_token: row.refresh_token, grant_type: 'refresh_token' });
        access = t.access_token;
        await admin.from('strava_tokens').update({
          access_token: t.access_token, refresh_token: t.refresh_token, expires_at: t.expires_at,
        }).eq('user_id', uid);
      }
      const days = Math.min(Math.max(Number(body.days) || 7, 1), 30);
      const after = Math.floor(Date.now() / 1000) - days * 86400;
      const r = await fetch(`https://www.strava.com/api/v3/athlete/activities?after=${after}&per_page=100`, {
        headers: { Authorization: `Bearer ${access}` },
      });
      if (r.status === 401) return json({ connected: false, acts: [], error: 'Strava access was removed. Connect again.' });
      if (!r.ok) throw new Error(`Strava answered ${r.status}`);
      const list = await r.json();
      const acts = list.map((a: Record<string, any>) => ({
        id: a.id,
        start: a.start_date_local, // local time, e.g. 2026-12-19T19:30:00Z
        type: a.sport_type || a.type,
        name: a.name,
        min: Math.round((a.moving_time || a.elapsed_time || 0) / 60),
        kcal: a.calories ? Math.round(a.calories) : a.kilojoules ? Math.round(a.kilojoules) : 0, // cycling: kJ of work is about kcal burned
        hr: a.average_heartrate ? Math.round(a.average_heartrate) : 0,
      }));
      return json({ connected: true, acts });
    }

    return json({ error: 'Unknown action' }, 400);
  } catch (e) {
    return json({ error: (e as Error).message || String(e) }, 500);
  }
});
