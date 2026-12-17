// Web Push Turun Yuk: pengingat minum, jatah kalori (05.00–21.00) & timbang
const HOSTS = ['fcm.googleapis.com', '.push.services.mozilla.com', '.push.apple.com', '.notify.windows.com'];
const enc = new TextEncoder();
const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const idOf = async ep => b64u(await crypto.subtle.digest('SHA-256', enc.encode(ep)));
const okEndpoint = ep => { try { const u = new URL(ep); return u.protocol === 'https:' && HOSTS.some(h => h[0] === '.' ? u.hostname.endsWith(h) : u.hostname === h); } catch { return false; } };

async function sendPush(env, endpoint) {
  const pub = unb64u(env.VAPID_PUBLIC);
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', d: env.VAPID_PRIVATE, x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33)) }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const part = o => b64u(enc.encode(JSON.stringify(o)));
  const data = part({ typ: 'JWT', alg: 'ES256' }) + '.' + part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 43200, sub: env.VAPID_SUBJECT || 'mailto:admin@example.com' });
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(data));
  return fetch(endpoint, { method: 'POST', headers: { TTL: '1800', Urgency: 'high', Authorization: `vapid t=${data}.${b64u(sig)}, k=${env.VAPID_PUBLIC}` } });
}

async function notify(env, id, endpoint, state, msgs) {
  state.pending = msgs;
  await env.PUSH.put('state:' + id, JSON.stringify(state));
  const r = await sendPush(env, endpoint);
  if (r.status === 404 || r.status === 410) await Promise.all([env.PUSH.delete('sub:' + id), env.PUSH.delete('state:' + id)]);
}

const elapsedText = ms => {
  const t = Math.max(0, Math.floor(ms / 60000)), h = Math.floor(t / 60), m = t % 60;
  if (!h && !m) return 'baru saja';
  if (!h) return `${m} menit lalu`;
  if (!m) return `${h} jam lalu`;
  return `${h} jam ${m} menit lalu`;
};

async function check(env, name) {
  const sub = await env.PUSH.get(name, 'json');
  if (!sub) return;
  const id = name.slice(4);
  const state = (await env.PUSH.get('state:' + id, 'json')) || {};
  const now = Date.now();
  const local = new Date(now + sub.offset * 60000); // jam lokal pengguna
  const day = local.toISOString().slice(0, 10);
  const mins = local.getUTCHours() * 60 + local.getUTCMinutes();
  const msgs = [];
  if (sub.waterMin > 0 && mins >= 300 && mins <= 1260 && sub.waterDone !== day) {
    const start = now - (mins - 300) * 60000; // 05.00 hari ini
    const since = Math.max(start, sub.lastWater || 0, state.water || 0);
    if (now - since >= sub.waterMin * 60000 - 60000) {
      state.water = now;
      msgs.push({ title: 'Waktunya Minum Air', body: 'Yuk minum 1 gelas, lalu catat di Turun Yuk.', tag: 'turunyuk-water' });
    }
  }
  const [h, m] = String(sub.weightTime || '07:00').split(':').map(Number);
  const target = h * 60 + m;
  if (sub.weighed !== day && state.weight !== day && mins >= target && mins <= target + 60) {
    state.weight = day;
    msgs.push({ title: 'Waktunya Timbang', body: 'Catat berat badan pagimu di Turun Yuk.', tag: 'turunyuk-weight' });
  }
  const every = sub.progressMin || 0;
  if (every > 0 && mins >= 300 && mins <= 1260) {
    const start = now - (mins - 300) * 60000;
    if (now - Math.max(start, state.progress || 0) >= every * 60000 - 60000) {
      state.progress = now;
      const p = sub.progressDay === day ? sub.progress : sub.progressNew;
      if (p) {
        let body = p.body;
        if (p.mealAt && p.wt) { // durasi sejak makan terakhir dihitung saat notifikasi dikirim
          const ml = new Date(p.mealAt + sub.offset * 60000);
          const clock = String(ml.getUTCHours()).padStart(2, '0') + '.' + String(ml.getUTCMinutes()).padStart(2, '0');
          body = `Makan ${clock} (${elapsedText(now - p.mealAt)}) • ${p.wt}`;
        }
        msgs.push({ title: p.title, body, tag: 'turunyuk-progress', silent: true });
      }
    }
  }
  if (msgs.length) await notify(env, id, sub.endpoint, state, msgs);
}

export default {
  async fetch(req, env, ctx) {
    const path = new URL(req.url).pathname;
    if (!path.startsWith('/api/')) return env.ASSETS.fetch(req);
    // Pembuat kunci: hanya aktif selama kunci belum dipasang
    if (path === '/api/buat-kunci' && !env.VAPID_PRIVATE) {
      const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
      return json({ VAPID_PUBLIC: b64u(await crypto.subtle.exportKey('raw', k.publicKey)), VAPID_PRIVATE: (await crypto.subtle.exportKey('jwk', k.privateKey)).d });
    }
    if (!env.PUSH || !env.VAPID_PUBLIC || !env.VAPID_PRIVATE) return json({ error: 'belum disetel' }, 503);
    if (path === '/api/key') return json({ key: env.VAPID_PUBLIC });
    if (req.method !== 'POST') return json({ error: 'not found' }, 404);
    const b = await req.json().catch(() => null);
    if (!b || !okEndpoint(b.endpoint)) return json({ error: 'data tidak valid' }, 400);
    const id = await idOf(b.endpoint);
    if (path === '/api/sync') {
      const txt = p => p && { title: String(p.title || '').slice(0, 80), body: String(p.body || '').slice(0, 160), mealAt: Number(p.mealAt) || 0, wt: String(p.wt || '').slice(0, 40) };
      const rec = JSON.stringify({ progressMin: Number(b.progressMin) || 0, progressDay: String(b.progressDay || '').slice(0, 10), progress: txt(b.progress), progressNew: txt(b.progressNew),  endpoint: b.endpoint, offset: Number(b.offset) || 0, waterMin: Number(b.waterMin) || 0, weightTime: String(b.weightTime || '07:00').slice(0, 5), lastWater: Number(b.lastWater) || 0, waterDone: String(b.waterDone || '').slice(0, 10), weighed: String(b.weighed || '').slice(0, 10) });
      if ((await env.PUSH.get('sub:' + id)) !== rec) await env.PUSH.put('sub:' + id, rec);
      return json({ ok: true });
    }
    if (path === '/api/water') { // tombol "+ Air" di notifikasi: tunda pengingat minum berikutnya
      const sub = await env.PUSH.get('sub:' + id, 'json');
      if (sub) { sub.lastWater = Date.now(); await env.PUSH.put('sub:' + id, JSON.stringify(sub)); }
      return json({ ok: true });
    }
    if (path === '/api/unsub') {
      await Promise.all([env.PUSH.delete('sub:' + id), env.PUSH.delete('state:' + id)]);
      return json({ ok: true });
    }
    if (path === '/api/pending') return json((await env.PUSH.get('state:' + id, 'json'))?.pending || []);
    if (path === '/api/test') {
      if (!(await env.PUSH.get('sub:' + id))) return json({ error: 'belum terdaftar' }, 404);
      const state = (await env.PUSH.get('state:' + id, 'json')) || {};
      ctx.waitUntil(new Promise(r => setTimeout(r, 10000)).then(() => notify(env, id, b.endpoint, state, [{ title: 'Uji Push Turun Yuk', body: 'Berhasil, notifikasi dikirim dari server.', tag: 'turunyuk-test' }])));
      return json({ ok: true });
    }
    return json({ error: 'not found' }, 404);
  },
  async scheduled(event, env, ctx) {
    if (!env.PUSH || !env.VAPID_PRIVATE) return;
    const { keys } = await env.PUSH.list({ prefix: 'sub:' });
    ctx.waitUntil(Promise.allSettled(keys.map(k => check(env, k.name))));
  }
};
