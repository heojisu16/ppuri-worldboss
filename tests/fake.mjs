// 검증용 가짜 환경: Supabase 저장소(PostgREST)와 로스트아크 API를 흉내 낸다.
export const tables = { wb_settings: [], wb_sessions: [], wb_login_attempts: [], wb_holidays: [], wb_weeks: [], wb_signups: [], wb_rosters: [], wb_feedback: [] };
const PK = { wb_feedback: ['id'], wb_settings: ['key'], wb_sessions: ['token_hash'], wb_login_attempts: ['id'], wb_holidays: ['day'], wb_weeks: ['week_start'], wb_signups: ['id'], wb_rosters: ['roster_key'] };
const DEFAULTS = {
  wb_weeks: () => ({ confirmed_day: null, confirmed_hour: null, layout: null, published: false, opener: '', gather: '' }),
  wb_signups: () => ({ id: crypto.randomUUID(), created_at: new Date(Date.now()).toISOString() }),
  wb_feedback: () => ({ id: crypto.randomUUID(), status: '접수', by_admin: false, images: [], image_count: 0, created_at: new Date(Date.now()).toISOString() }),
  wb_login_attempts: () => ({ id: Math.floor(Math.random() * 1e9), at: new Date(Date.now()).toISOString() }),
};
export const discord = { status: 200, sent: [], dms: [] }; // 보낸 글 기록
export const lostark = { status: 200, calls: 0, rosters: {} }; // rosters: 이름 → [{CharacterName, CharacterClassName, ItemAvgLevel, _cp, _guild}]

function match(row, filters) {
  return filters.every(([col, expr]) => {
    const v = row[col];
    const dot = expr.indexOf('.');
    const op = expr.slice(0, dot);
    const arg = expr.slice(dot + 1);
    if (op === 'eq') return String(v) === arg;
    if (op === 'neq') return String(v) !== arg;
    if (op === 'gt') return String(v) > arg;
    if (op === 'lt') return String(v) < arg;
    if (op === 'is') return String(v) === arg;
    if (op === 'in') return arg.slice(1, -1).split(',').includes(String(v));
    if (op === 'cs') return arg.slice(1, -1).split(',').every((x) => (v || []).includes(x));
    throw new Error('가짜 저장소가 모르는 조건: ' + expr);
  });
}

function rest(method, url, init) {
  const u = new URL(url);
  const table = u.pathname.split('/').pop();
  if (!tables[table]) return new Response('{"message":"no table"}', { status: 404 });
  const params = [...u.searchParams.entries()];
  const filters = params.filter(([k]) => !['select', 'order', 'limit', 'on_conflict'].includes(k));
  const prefer = (init.headers.prefer || '');
  if (!init.headers.apikey) return new Response('{"message":"no key"}', { status: 401 });
  if (method === 'GET') {
    let rows = tables[table].filter((r) => match(r, filters));
    const order = u.searchParams.get('order');
    if (order) {
      const [col, dir] = order.split('.');
      rows = rows.slice().sort((a, b) => (a[col] < b[col] ? -1 : a[col] > b[col] ? 1 : 0) * (dir === 'desc' ? -1 : 1));
    }
    const limit = u.searchParams.get('limit');
    if (limit) rows = rows.slice(0, +limit);
    return new Response(JSON.stringify(rows), { status: 200 });
  }
  if (method === 'POST') {
    const body = JSON.parse(init.body);
    const conflict = (u.searchParams.get('on_conflict') || PK[table].join(',')).split(',');
    const out = [];
    for (const item of body) {
      const row = { ...(DEFAULTS[table] ? DEFAULTS[table]() : {}), ...item };
      const hit = tables[table].find((r) => conflict.every((c) => String(r[c]) === String(row[c])));
      if (hit) {
        if (prefer.includes('merge-duplicates')) { Object.assign(hit, item); out.push(hit); }
        else if (prefer.includes('ignore-duplicates')) { /* 그대로 둠 */ }
        else return new Response('{"message":"duplicate key"}', { status: 409 });
      } else { tables[table].push(row); out.push(row); }
    }
    return new Response(prefer.includes('return=representation') ? JSON.stringify(out) : '', { status: 201 });
  }
  if (method === 'PATCH') {
    const body = JSON.parse(init.body);
    tables[table].filter((r) => match(r, filters)).forEach((r) => Object.assign(r, body));
    return new Response(null, { status: 204 });
  }
  if (method === 'DELETE') {
    tables[table] = tables[table].filter((r) => !match(r, filters));
    return new Response(null, { status: 204 });
  }
  return new Response('', { status: 405 });
}

function game(url, init) {
  lostark.calls++;
  if (init.headers.authorization !== 'bearer TESTKEY') return new Response('', { status: 401 });
  if (lostark.status !== 200) return new Response('', { status: lostark.status });
  const path = decodeURIComponent(new URL(url).pathname);
  if (path === '/news/events') return new Response('[]', { status: 200 });
  let m = path.match(/^\/characters\/(.+)\/siblings$/);
  if (m) {
    const r = Object.values(lostark.rosters).find((list) => list.some((c) => c.CharacterName === m[1]));
    return new Response(JSON.stringify(r ? r.map((c) => ({ ServerName: '루페온', CharacterName: c.CharacterName, CharacterLevel: 70, CharacterClassName: c.CharacterClassName, ItemAvgLevel: c.ItemAvgLevel })) : null), { status: 200 });
  }
  m = path.match(/^\/armories\/characters\/(.+)\/profiles$/);
  if (m) {
    for (const list of Object.values(lostark.rosters)) {
      const c = list.find((x) => x.CharacterName === m[1]);
      if (c) return new Response(JSON.stringify({ CharacterName: c.CharacterName, CharacterClassName: c.CharacterClassName, ItemAvgLevel: c.ItemAvgLevel, CombatPower: c._cp, GuildName: c._guild }), { status: 200 });
    }
    return new Response('null', { status: 200 });
  }
  m = path.match(/^\/armories\/characters\/([^/]+)$/);
  if (m) {
    // 묶음 조회: 프로필 + 아크 패시브. _ark(직각 이름)가 있으면 Title과 깨달음 노드로 내려준다
    if (lostark.noArmory) return new Response('', { status: 400 });
    for (const list of Object.values(lostark.rosters)) {
      const c = list.find((x) => x.CharacterName === m[1]);
      if (c) return new Response(JSON.stringify({
        ArmoryProfile: { CharacterName: c.CharacterName, CharacterClassName: c.CharacterClassName, ItemAvgLevel: c.ItemAvgLevel, CombatPower: c._cp, GuildName: c._guild },
        ArkPassive: c._ark ? { Title: c._title === undefined ? c._ark : c._title, IsArkPassive: true, Effects: [
          { Name: '진화', Description: "<FONT color='#F1D594'>진화</FONT> 1티어 치명 Lv.10" },
          { Name: '깨달음', Description: "<FONT color='#83E9FF'>깨달음</FONT> 1티어 " + c._ark + ' Lv.1' },
          { Name: '깨달음', Description: "<FONT color='#83E9FF'>깨달음</FONT> 2티어 보조 노드 Lv.3" },
        ] } : { Title: null, IsArkPassive: false, Effects: [] },
      }), { status: 200 });
    }
    return new Response('null', { status: 200 });
  }
  return new Response('', { status: 404 });
}

export function install() {
  process.env.SUPABASE_URL = 'http://db.test';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service';
  process.env.LOSTARK_API_KEY = 'TESTKEY';
  process.env.ADMIN_PASSWORD = 'admin-first';
  process.env.MEMBER_PASSWORD = 'member-first';
  process.env.DISCORD_WEBHOOK_URL = 'https://discord.com/api/webhooks/123456789/test-TOKEN_value';
  globalThis.fetch = async (url, init = {}) => {
    const s = String(url);
    init.headers = init.headers || {};
    if (s.startsWith('http://db.test/rest/v1/')) return rest(init.method || 'GET', s, init);
    if (s.startsWith('https://developer-lostark.game.onstove.com')) return game(s, init);
    if (s === 'https://discord.com/api/v10/users/@me/channels') {
      // 봇이 DM 방을 여는 요청: 토큰이 맞고 받는 사람이 DM을 막지 않았을 때만 열린다
      if ((init.headers || {}).authorization !== 'Bot test-bot-token') return new Response('{}', { status: 401 });
      const to = JSON.parse(init.body).recipient_id;
      if (to === '999999999999999999') return new Response('{"code":50007}', { status: 403 });
      return new Response(JSON.stringify({ id: 'dm-' + to }), { status: 200 });
    }
    if (s.startsWith('https://discord.com/api/v10/channels/dm-')) {
      discord.dms.push({ to: s.split('/dm-')[1].split('/')[0], ...JSON.parse(init.body) });
      return new Response('{}', { status: 200 });
    }
    if (s.startsWith('https://discord.com/api/webhooks/')) {
      // 알고 있는 웹후크 하나만 살아 있는 것으로 친다
      const known = s.split('?')[0] === 'https://discord.com/api/webhooks/123456789/test-TOKEN_value';
      if (!known) return new Response('{"message":"Unknown Webhook"}', { status: 404 });
      if ((init.method || 'GET') === 'GET') return new Response(JSON.stringify({ id: '123456789', name: '월드보스 알림' }), { status: discord.status });
      if (discord.status === 200) discord.sent.push(JSON.parse(init.body));
      return new Response('{}', { status: discord.status });
    }
    throw new Error('검증 중 허용하지 않은 주소: ' + s);
  };
}
