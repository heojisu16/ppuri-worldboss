// 뿌리·거목 길드 월드 보스 신청·편성 서버 기능
// 사이트는 이 기능만 호출하고, 표(wb_*)에는 직접 접근하지 못한다.

const LA = 'https://developer-lostark.game.onstove.com';
const SUP = ['바드', '홀리나이트', '도화가', '발키리'];
const DOW = ['일', '월', '화', '수', '목', '금', '토'];
const MIN_LEVEL = 1700;
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const SESSION_DAYS = 30;
const DISCORD_HOOK = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/;

const env = (k: string): string => {
  const g = globalThis as any;
  return (g.Deno ? g.Deno.env.get(k) : g.process?.env?.[k]) ?? '';
};

class Fail extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, GET, OPTIONS',
  'access-control-max-age': '86400',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'content-type': 'application/json; charset=utf-8' } });

// ---------- 날짜 (한국 시각 기준) ----------
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (date: string, n: number) => ymd(new Date(Date.parse(date + 'T00:00:00Z') + n * DAY));
// 한국 날짜·시각 → 절대 시각(ms)
const kstAt = (date: string, h: number, m = 0, s = 0) => Date.parse(date + 'T00:00:00Z') - 9 * HOUR + h * HOUR + m * 60000 + s * 1000;
// 주간 초기화(수요일 06:00)가 지난 가장 최근 수요일
function cycleStart(nowMs: number): string {
  const t = new Date(nowMs + 9 * HOUR - 6 * HOUR);
  const back = (t.getUTCDay() - 3 + 7) % 7;
  return addDays(ymd(t), -back);
}
// 마감: 가장 빠른 신청일 전날 23:59:59. 따로 고르지 않은 주는 화요일만 여니 월요일 밤이 기본
const dayBeforeEnd = (date: string) => new Date(kstAt(addDays(date, -1), 23, 59, 59)).toISOString();
const defaultDeadline = (start: string) => dayBeforeEnd(addDays(start, 6));
function weekLabel(start: string): string {
  const fri = addDays(start, 2);
  return `${+fri.slice(5, 7)}월 ${Math.ceil(+fri.slice(8, 10) / 7)}주차`;
}

// ---------- 저장소 ----------
function dbKey(): string {
  const legacy = env('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  try {
    const d = JSON.parse(env('SUPABASE_SECRET_KEYS') || '{}');
    return d.default || (Object.values(d)[0] as string) || '';
  } catch (_e) {
    return '';
  }
}
async function db(method: string, path: string, body?: unknown, prefer?: string): Promise<any> {
  const key = dbKey();
  const headers: Record<string, string> = { apikey: key, authorization: 'Bearer ' + key, 'content-type': 'application/json' };
  if (prefer) headers.prefer = prefer;
  const r = await fetch(env('SUPABASE_URL') + '/rest/v1/' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) {
    console.error('db', method, path.split('?')[0], r.status, text.slice(0, 300));
    throw new Fail('저장 중 문제가 생겼습니다 (' + r.status + ')', 500);
  }
  return text ? JSON.parse(text) : null;
}
const q = (v: string) => encodeURIComponent(v);
async function getSettings(): Promise<Record<string, string>> {
  const rows = await db('GET', 'wb_settings?select=key,value');
  const out: Record<string, string> = {};
  rows.forEach((r: any) => { out[r.key] = r.value; });
  return out;
}
const setSetting = (key: string, value: string) =>
  db('POST', 'wb_settings', [{ key, value, updated_at: new Date().toISOString() }], 'resolution=merge-duplicates');

// ---------- 비밀번호·입장 ----------
const b64 = (buf: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(buf as ArrayBuffer)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function sha256hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
async function pbkdf2(pw: string, salt: Uint8Array, iter: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256));
}
async function hashPw(pw: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iter = 100000;
  return `pbkdf2$${iter}$${b64(salt)}$${b64(await pbkdf2(pw, salt, iter))}`;
}
// 길이와 상관없이 같은 시간에 비교
async function sameText(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([sha256hex('wb:' + a), sha256hex('wb:' + b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}
async function verifyPw(pw: string, stored: string): Promise<boolean> {
  const p = stored.split('$');
  if (p.length !== 4 || p[0] !== 'pbkdf2') return false;
  const got = await pbkdf2(pw, unb64(p[2]), +p[1]);
  return sameText(b64(got), p[3]);
}
// 사이트에서 바꾼 비밀번호가 있으면 그것을, 없으면 처음 등록해 둔 값을 쓴다
async function matches(pw: string, role: 'admin' | 'member', st: Record<string, string>): Promise<boolean> {
  if (!pw) return false;
  const stored = st[role + '_pw'];
  if (stored) return verifyPw(pw, stored);
  const first = env(role === 'admin' ? 'ADMIN_PASSWORD' : 'MEMBER_PASSWORD');
  return first ? sameText(pw, first) : false;
}
async function roleOf(pw: string): Promise<'admin' | 'member' | null> {
  const st = await getSettings();
  if (await matches(pw, 'admin', st)) return 'admin';
  if (await matches(pw, 'member', st)) return 'member';
  return null;
}
async function sessionRole(token: unknown): Promise<'admin' | 'member' | null> {
  if (typeof token !== 'string' || token.length < 20) return null;
  const rows = await db('GET', `wb_sessions?token_hash=eq.${await sha256hex(token)}&select=role,expires_at`);
  if (!rows.length || Date.parse(rows[0].expires_at) < Date.now()) return null;
  return rows[0].role;
}

// ---------- 주차 ----------
async function targetWeek(nowMs: number): Promise<any> {
  const cur = cycleStart(nowMs);
  const row = (await db('GET', `wb_weeks?week_start=eq.${cur}`))[0];
  let target = cur;
  if (!row && (await db('GET', `wb_weeks?week_start=eq.${addDays(cur, 7)}&select=week_start`)).length) {
    // 이미 다음 주 신청을 받고 있었다면 되돌아가지 않는다
    target = addDays(cur, 7);
  } else if (row && row.confirmed_day) {
    // 확정한 시간이 지나면 다음 주 신청으로 넘어감
    if (nowMs > kstAt(row.confirmed_day, row.confirmed_hour) + 3 * HOUR) target = addDays(cur, 7);
  } else {
    // 마감이 지났는데 신청이 한 건도 없으면 다음 주 신청으로 넘어감
    const deadline = Date.parse(row ? row.deadline : defaultDeadline(cur));
    if (nowMs > deadline) {
      const any = await db('GET', `wb_signups?week_start=eq.${cur}&select=id&limit=1`);
      if (!any.length) target = addDays(cur, 7);
    }
  }
  let w = target === cur ? row : (await db('GET', `wb_weeks?week_start=eq.${target}`))[0];
  if (!w) {
    await db('POST', 'wb_weeks', [{ week_start: target, deadline: defaultDeadline(target) }], 'resolution=ignore-duplicates');
    w = (await db('GET', `wb_weeks?week_start=eq.${target}`))[0];
  }
  return w;
}
// 월드 보스 요일(금·일·화)과 여는 시간: 평일 20~21시, 주말·공휴일 14~23시 (wb_settings의 weekday_from·weekday_to로 바꿀 수 있음)
async function weekDays(start: string, st: Record<string, string> = {}): Promise<any[]> {
  const hour = (v: string | undefined, d: number) => (/^\d{1,2}$/.test(v || '') && +v! >= 0 && +v! <= 23 ? +v! : d);
  const wFrom = hour(st.weekday_from, 20);
  const wTo = Math.max(wFrom, hour(st.weekday_to, 21));
  const dates = [2, 4, 6].map((n) => addDays(start, n));
  const hol = await db('GET', `wb_holidays?day=in.(${dates.join(',')})&select=day,name`);
  return dates.map((date) => {
    const dow = new Date(date + 'T00:00:00Z').getUTCDay();
    const h = hol.find((x: any) => x.day === date);
    const kind = h ? '공휴일' : dow === 0 ? '주말' : '평일';
    return { date, dow: DOW[dow], md: `${+date.slice(5, 7)}/${+date.slice(8, 10)}`, kind, holiday: !!h, from: kind === '평일' ? wFrom : 14, to: kind === '평일' ? wTo : 23 };
  });
}
function openSlots(days: any[]): string[] {
  const out: string[] = [];
  days.forEach((d) => { (d.hours as number[]).forEach((h) => out.push(`${d.date}/${h}`)); });
  return out;
}
// 관리자가 고른 일정: 요일(금·일·화)마다 신청 받을 시간 목록. 빈 목록이면 그날은 닫힘. 새벽은 고를 수 없다(10~23시)
const DKEY = ['fri', 'sun', 'tue'];
function cleanSched(v: any): Record<string, number[]> | null {
  if (!v || typeof v !== 'object') return null;
  const out: Record<string, number[]> = {};
  for (const k of DKEY) {
    const a = v[k];
    if (!Array.isArray(a) || !a.every((h) => Number.isInteger(h) && h >= 10 && h <= 23)) return null;
    out[k] = [...new Set(a as number[])].sort((x, y) => x - y);
  }
  return out;
}
function parseSched(raw: string | undefined): Record<string, number[]> | null {
  if (!raw) return null;
  try { return cleanSched(JSON.parse(raw)); } catch (_e) { return null; }
}
const hoursBetween = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
// 불편사항 접수
const FB_IMG = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;
// 디스코드 웹후크 주소: 사이트에서 등록한 값이 먼저, 없으면 서버에 등록해 둔 값
const hookOf = (st: Record<string, string>) => (st.discord_webhook || env('DISCORD_WEBHOOK_URL')).trim();
function hookUrl(raw: string): URL | null {
  try {
    const u = new URL(raw.trim());
    return DISCORD_HOOK.test(u.origin + u.pathname) ? u : null;
  } catch (_e) {
    return null;
  }
}
const guildNames = (st: Record<string, string>) => ({ main: st.guild_main || '뿌리', sub: st.guild_sub || '거목' });
const isClosed = (w: any, nowMs: number) => !!w.confirmed_day || nowMs > Date.parse(w.deadline);
const pub = (s: any, withSlots: boolean, open: string[]) => ({
  id: s.id,
  rosterKey: s.roster_key,
  nick: s.char_name,
  cls: s.class_name,
  role: s.role,
  cp: +s.combat_power,
  ilvl: +s.item_level,
  guild: s.guild,
  alt: s.alt_name ? { nick: s.alt_name, cls: s.alt_class, cp: +s.alt_power } : null,
  ark: s.ark_title || (s.ark_nodes || []).length ? { title: s.ark_title || '', nodes: s.ark_nodes || [] } : null,
  ...(withSlots ? { slots: (s.slots || []).filter((x: string) => open.includes(x)) } : {}),
});

// ---------- 로스트아크 ----------
async function la(path: string): Promise<any> {
  const key = env('LOSTARK_API_KEY').trim().replace(/^bearer\s+/i, '');
  if (!key) throw new Fail('로스트아크 API 키가 등록되지 않았습니다', 500);
  const r = await fetch(LA + path, { headers: { accept: 'application/json', authorization: 'bearer ' + key } });
  if (r.status === 401 || r.status === 403) throw new Fail('로스트아크 API 키가 올바르지 않습니다', 502);
  if (r.status === 429) throw new Fail('조회가 몰려 있습니다. 1분 뒤 다시 시도해 주세요', 429);
  if (r.status === 503) throw new Fail('로스트아크가 점검 중입니다', 503);
  if (!r.ok) throw new Fail('로스트아크 조회에 실패했습니다 (' + r.status + ')', 502);
  return r.json();
}
const num = (v: unknown) => {
  const n = parseFloat(String(v ?? '').replace(/,/g, ''));
  return isFinite(n) ? n : 0;
};
// 직업 각인: 아크 패시브의 대표 이름(Title)과 깨달음에서 찍은 노드 이름들
function arkOf(a: any): { title: string; nodes: string[] } {
  const title = typeof a?.Title === 'string' ? a.Title.trim().slice(0, 30) : '';
  const nodes: string[] = [];
  for (const e of Array.isArray(a?.Effects) ? a.Effects : []) {
    if (e?.Name !== '깨달음' || typeof e.Description !== 'string') continue;
    const m = e.Description.replace(/<[^>]*>/g, '').match(/티어\s+(.+?)\s+Lv\.?\s*\d+/);
    if (m && nodes.length < 12) nodes.push(m[1].trim().slice(0, 30));
  }
  return { title, nodes };
}
// 전투력(프로필)과 직업 각인을 한 번에 조회. 묶음 조회가 안 되면 프로필만 가져온다
async function armory(name: string): Promise<{ prof: any; ark: { title: string; nodes: string[] } }> {
  try {
    const r = await la('/armories/characters/' + q(name) + '?filters=profiles%2Barkpassive');
    if (r === null) return { prof: null, ark: arkOf(null) };
    if (r && (r.ArmoryProfile || r.ArkPassive)) return { prof: r.ArmoryProfile || null, ark: arkOf(r.ArkPassive) };
  } catch (e) {
    if (!(e instanceof Fail) || e.status === 429 || e.status === 503) throw e;
  }
  return { prof: await la('/armories/characters/' + q(name) + '/profiles'), ark: arkOf(null) };
}
// 직업별 직각 설정: 분류(root) · 직업(cls) · 직각(name) · 구분(type: 사멸·타대 등) · 줄임말(short)
// 관리자가 사이트에서 고치면 wb_settings의 builds에 저장되고, 없으면 아래 기본값을 쓴다
// 시너지 기본값(직업별). 직업 설정에서 줄마다 바꿀 수 있고, 시너지 칸 없이 저장돼 있던 줄은 이 값으로 채운다
const SYN_BY_CLS: Record<string, string[]> = {
  '디스트로이어': ['방깎'], '워로드': ['방깎', '백헤드'], '블래스터': ['방깎'], '서머너': ['방깎'], '리퍼': ['방깎'], '환수사': ['방깎'],
  '배틀마스터': ['치적'], '스트라이커': ['치적'], '데빌헌터': ['치적'], '건슬링어': ['치적'], '아르카나': ['치적'], '기상술사': ['치적'],
  '창술사': ['치피증'], '호크아이': ['치피증'],
  '버서커': ['피증'], '슬레이어': ['피증'], '인파이터': ['피증'], '브레이커': ['피증'], '소서리스': ['피증'], '데모닉': ['피증'], '소울이터': ['피증'],
  '기공사': ['공증'], '스카우터': ['공증'],
  '블레이드': ['백헤드'],
};
const B = (root: string, cls: string, name: string, type: string, short: string) => ({ root, cls, name, type, short, syn: SYN_BY_CLS[cls] || [] });
const DEFAULT_BUILDS = [
  B('전사', '버서커', '광기', '타대', '광기'), B('전사', '버서커', '광전사의 비기', '타대', '비기'),
  B('전사', '디스트로이어', '분노의 망치', '', '분망'), B('전사', '디스트로이어', '중력 수련', '타대', '중수'),
  B('전사', '워로드', '전투 태세', '타대', '전태'), B('전사', '워로드', '고독한 기사', '', '고기'),
  B('전사', '홀리나이트', '축복의 오라', '', '축오'), B('전사', '홀리나이트', '심판자', '타대', '심판'),
  B('전사', '슬레이어', '처단자', '사멸', '처단'), B('전사', '슬레이어', '포식자', '사멸', '포식'),
  B('전사', '발키리', '빛의 기사', '', '빛기'), B('전사', '발키리', '해방자', '', '해방'),
  B('무도가', '배틀마스터', '오의 강화', '타대', '오의'), B('무도가', '배틀마스터', '초심', '사멸', '초심'),
  B('무도가', '인파이터', '극의: 체술', '사멸', '체술'), B('무도가', '인파이터', '충격 단련', '사멸', '충단'),
  B('무도가', '기공사', '세맥타통', '타대', '세맥'), B('무도가', '기공사', '역천지체', '타대', '역천'),
  B('무도가', '창술사', '절정', '사멸', '절정'), B('무도가', '창술사', '절제', '사멸', '절제'),
  B('무도가', '스트라이커', '일격필살', '사멸', '일격'), B('무도가', '스트라이커', '오의난무', '사멸', '난무'),
  B('무도가', '브레이커', '수라의 길', '사멸', '수라'), B('무도가', '브레이커', '권왕파천무', '타대', '권왕'),
  B('헌터', '데빌헌터', '전술 탄환', '사멸', '전탄'), B('헌터', '데빌헌터', '핸드거너', '사멸', '핸건'),
  B('헌터', '블래스터', '화력 강화', '타대', '화강'), B('헌터', '블래스터', '포격 강화', '타대', '포강'),
  B('헌터', '호크아이', '두 번째 동료', '타대', '두동'), B('헌터', '호크아이', '죽음의 습격', '타대', '죽습'),
  B('헌터', '스카우터', '아르데타인의 기술', '타대', '기술'), B('헌터', '스카우터', '진화의 유산', '', '유산'),
  B('헌터', '건슬링어', '피스메이커', '', '피메'), B('헌터', '건슬링어', '사냥의 시간', '', '사시'),
  B('마법사', '바드', '절실한 구원', '', '절구'), B('마법사', '바드', '진실된 용맹', '타대', '진용'),
  B('마법사', '서머너', '상급 소환사', '타대', '상소'), B('마법사', '서머너', '넘치는 교감', '타대', '교감'),
  B('마법사', '아르카나', '황후의 은총', '타대', '황후'), B('마법사', '아르카나', '황제의 칙령', '타대', '황제'),
  B('마법사', '소서리스', '점화', '타대', '점화'), B('마법사', '소서리스', '환류', '타대', '환류'),
  B('암살자', '블레이드', '잔재된 기운', '사멸', '잔재'), B('암살자', '블레이드', '버스트', '사멸', '버스트'),
  B('암살자', '데모닉', '멈출 수 없는 충동', '', '충동'), B('암살자', '데모닉', '완벽한 억제', '', '억제'),
  B('암살자', '리퍼', '달의 소리', '사멸', '달소'), B('암살자', '리퍼', '갈증', '사멸', '갈증'),
  B('암살자', '소울이터', '만월의 집행자', '', '만월'), B('암살자', '소울이터', '그믐의 경계', '', '그믐'),
  B('스페셜리스트', '도화가', '만개', '', '만개'), B('스페셜리스트', '도화가', '회귀', '타대', '회귀'),
  B('스페셜리스트', '기상술사', '질풍노도', '타대', '질풍'), B('스페셜리스트', '기상술사', '이슬비', '타대', '이슬비'),
  B('스페셜리스트', '환수사', '야성', '', '야성'), B('스페셜리스트', '환수사', '환수 각성', '', '환각'),
];
function cleanBuilds(v: unknown): ReturnType<typeof B>[] | null {
  if (!Array.isArray(v) || v.length > 300) return null;
  const out: ReturnType<typeof B>[] = [];
  for (const r of v) {
    const t = (x: unknown, max: number) => (typeof x === 'string' && x.trim().length <= max ? x.trim() : null);
    const row = { root: t(r?.root, 10), cls: t(r?.cls, 12), name: t(r?.name, 20), type: t(r?.type, 4), short: t(r?.short, 8) };
    if (row.root === null || row.cls === null || row.name === null || row.type === null || row.short === null) return null;
    if (!row.root || !row.cls) return null;
    const syn = Array.isArray(r?.syn)
      ? [...new Set((r.syn as unknown[]).filter((x): x is string => typeof x === 'string' && !!x.trim() && x.trim().length <= 6).map((x) => x.trim()))].slice(0, 6)
      : SYN_BY_CLS[row.cls] || [];
    out.push({ ...row, syn } as ReturnType<typeof B>);
  }
  return out;
}
function buildsOf(st: Record<string, string>): ReturnType<typeof B>[] {
  try { return cleanBuilds(JSON.parse(st.builds || 'null')) || DEFAULT_BUILDS; } catch (_e) { return DEFAULT_BUILDS; }
}
const validName = (v: unknown): v is string => typeof v === 'string' && /^[0-9A-Za-z가-힣]{2,12}$/.test(v);
// 원정대 캐릭터 목록: 1700 이상 가운데 아이템 레벨 높은 순으로 limit개의 전투력·길드를 조회
async function fetchRoster(name: string, limit: number): Promise<any> {
  const sib = await la('/characters/' + q(name) + '/siblings');
  if (!Array.isArray(sib) || !sib.length) throw new Fail('캐릭터를 찾을 수 없습니다', 404);
  const all = sib.map((c: any) => ({ nick: c.CharacterName as string, cls: c.CharacterClassName as string, ilvl: num(c.ItemAvgLevel) }));
  const eligible = all.filter((c) => c.ilvl >= MIN_LEVEL).sort((a, b) => b.ilvl - a.ilvl);
  const top = eligible.slice(0, limit);
  const arms = await Promise.all(top.map((c) => armory(c.nick)));
  const chars = top.map((c, i) => ({
    nick: c.nick,
    cls: c.cls,
    ilvl: c.ilvl,
    cp: num(arms[i].prof?.CombatPower),
    guild: (arms[i].prof?.GuildName as string) || '',
    sup: SUP.includes(c.cls),
    ark: arms[i].ark,
  }));
  const names = all.map((c) => c.nick).sort();
  const row = { roster_key: names[0], names, data: { chars, more: eligible.length - top.length, low: all.length - eligible.length }, fetched_at: new Date(Date.now()).toISOString() };
  await db('POST', 'wb_rosters', [row], 'resolution=merge-duplicates');
  return row;
}
async function getRoster(name: string, maxAgeMs: number, limit = 8): Promise<any> {
  const rows = await db('GET', `wb_rosters?names=cs.${q('{' + name + '}')}&order=fetched_at.desc&limit=1`);
  const hit = rows[0];
  // 저장해 둔 목록이 최근 것이고, 더 보기를 눌렀을 때 빠진 캐릭터가 없으면 그대로 씀
  if (hit && Date.now() - Date.parse(hit.fetched_at) < maxAgeMs && (limit <= hit.data.chars.length || hit.data.more === 0)) return hit;
  return fetchRoster(name, limit);
}

// ---------- 처리 ----------
async function handle(b: any, ip: string): Promise<any> {
  const action = b.action;
  const nowMs = Date.now();

  if (action === 'health') {
    const st = await getSettings();
    let check: any = null;
    try { check = JSON.parse(st.lostark_check || 'null'); } catch (_e) { check = null; }
    // 로스트아크 키 확인은 10분에 한 번만
    if (env('LOSTARK_API_KEY') && (!check || nowMs - check.at > 10 * 60000)) {
      let status = 'ok';
      try { await la('/news/events'); } catch (e) { status = (e as Error).message; }
      // 직각(아크 패시브) 조회가 되는지도 신청자 한 명으로 확인해 둔다
      let ark = 'skip';
      if (status === 'ok') {
        try {
          const one = (await db('GET', 'wb_signups?select=char_name&order=updated_at.desc&limit=1'))[0];
          if (one) {
            const a = await armory(one.char_name);
            ark = !a.prof ? 'no-profile' : a.ark.title ? 'title' : a.ark.nodes.length ? 'nodes' : 'none';
          }
        } catch (_e) { ark = 'error'; }
      }
      check = { at: nowMs, status, ark };
      await setSetting('lostark_check', JSON.stringify(check));
    }
    return {
      ok: true,
      secrets: { api: !!env('LOSTARK_API_KEY'), admin: !!env('ADMIN_PASSWORD') || !!st.admin_pw, member: !!env('MEMBER_PASSWORD') || !!st.member_pw, discord: !!hookOf(st) },
      lostark: check ? check.status : 'API 키 없음',
      ark: check?.ark || 'skip',
    };
  }

  if (action === 'login') {
    const ipHash = await sha256hex('wb-ip:' + ip);
    const since = new Date(nowMs - 10 * 60000).toISOString();
    const fails = await db('GET', `wb_login_attempts?ip_hash=eq.${ipHash}&ok=is.false&at=gt.${q(since)}&select=id`);
    if (fails.length >= 10) throw new Fail('잠시 후 다시 시도해 주세요', 429);
    const role = typeof b.password === 'string' && b.password.length <= 64 ? await roleOf(b.password) : null;
    await db('POST', 'wb_login_attempts', [{ ip_hash: ipHash, ok: !!role }]);
    if (!role) throw new Fail('비밀번호가 맞지 않습니다', 401);
    const token = [...crypto.getRandomValues(new Uint8Array(32))].map((x) => x.toString(16).padStart(2, '0')).join('');
    await db('POST', 'wb_sessions', [{ token_hash: await sha256hex(token), role, expires_at: new Date(nowMs + SESSION_DAYS * DAY).toISOString() }]);
    // 지난 기록 정리
    await db('DELETE', `wb_sessions?expires_at=lt.${q(new Date(nowMs).toISOString())}`);
    await db('DELETE', `wb_login_attempts?at=lt.${q(new Date(nowMs - DAY).toISOString())}`);
    return { token, role };
  }

  const role = await sessionRole(b.token);
  if (!role) throw new Fail('다시 입장해 주세요', 401);
  const admin = role === 'admin';
  const needAdmin = () => { if (!admin) throw new Fail('관리자만 할 수 있습니다', 403); };

  if (action === 'logout') {
    await db('DELETE', `wb_sessions?token_hash=eq.${await sha256hex(b.token)}`);
    return { ok: true };
  }

  if (action === 'change_password') {
    needAdmin();
    const target = b.target === 'admin' ? 'admin' : b.target === 'member' ? 'member' : null;
    if (!target) throw new Fail('바꿀 대상을 골라 주세요');
    const next = b.next;
    if (typeof next !== 'string' || next.length < 4 || next.length > 64) throw new Fail('새 비밀번호는 4~64자로 정해 주세요');
    const st = await getSettings();
    if (typeof b.current !== 'string' || !(await matches(b.current, 'admin', st))) throw new Fail('현재 관리자 비밀번호가 맞지 않습니다', 403);
    const other = target === 'admin' ? 'member' : 'admin';
    if (await matches(next, other, st)) throw new Fail('관리자와 길드원 비밀번호는 서로 달라야 합니다');
    await setSetting(target + '_pw', await hashPw(next));
    // 바뀐 쪽은 다시 입장해야 함 (지금 쓰는 관리자 입장은 유지)
    await db('DELETE', `wb_sessions?role=eq.${target}&token_hash=neq.${await sha256hex(b.token)}`);
    return { ok: true };
  }

  // ----- 불편사항 접수 (길드원·관리자 모두) -----
  if (typeof action === 'string' && action.startsWith('feedback_')) {
    const owner = typeof b.owner === 'string' && b.owner.length >= 16 && b.owner.length <= 64 ? await sha256hex('wb-fb:' + b.owner) : '';
    const canEdit = (r: any) => r.status === '접수' && (admin || (!!owner && r.owner_hash === owner));
    // 관리자가 쓴 요청은 길드원에게 보이지 않는다
    const visible = (r: any) => admin || !r.by_admin || (!!owner && r.owner_hash === owner);
    const one = async () => {
      if (typeof b.id !== 'string' || !/^[0-9a-f-]{36}$/.test(b.id)) throw new Fail('요청을 찾을 수 없습니다', 404);
      const r = (await db('GET', `wb_feedback?id=eq.${b.id}`))[0];
      if (!r || !visible(r)) throw new Fail('요청을 찾을 수 없습니다', 404);
      return r;
    };
    if (action === 'feedback_list') {
      const rows = await db('GET', 'wb_feedback?select=id,title,body,author,status,owner_hash,by_admin,image_count,created_at&order=created_at.desc&limit=100');
      const items = rows.filter(visible).map((r: any) => ({ id: r.id, title: r.title, body: r.body, author: r.author, status: r.status, at: r.created_at, images: r.image_count || 0, canEdit: canEdit(r) }));
      if (!admin) return { items };
      const set = await db('GET', 'wb_settings?key=in.(fb_webhook,fb_mention,fb_done_dm)&select=key,value');
      const hook = (set.find((x: any) => x.key === 'fb_webhook')?.value || '') as string;
      return {
        items, hook: !!hook, hookTail: (hookUrl(hook)?.pathname || '').slice(-4), mention: set.find((x: any) => x.key === 'fb_mention')?.value || '',
        doneDm: set.find((x: any) => x.key === 'fb_done_dm')?.value || '', bot: !!env('DISCORD_BOT_TOKEN'),
      };
    }
    if (action === 'feedback_images') return { images: (await one()).images || [] };
    if (action === 'feedback_save') {
      const title = typeof b.title === 'string' ? b.title.trim() : '';
      const body = typeof b.body === 'string' ? b.body.trim() : '';
      if (!title || title.length > 80) throw new Fail('제목을 80자 안으로 적어 주세요');
      if (!body || body.length > 3000) throw new Fail('내용을 3000자 안으로 적어 주세요');
      const patch: Record<string, unknown> = { title, body, updated_at: new Date().toISOString() };
      if (b.images !== undefined) {
        if (!Array.isArray(b.images) || b.images.length > 5 || !b.images.every((x: unknown) => typeof x === 'string' && x.length <= 900000 && FB_IMG.test(x))) {
          throw new Fail('캡쳐는 5장까지, 사진 파일만 붙일 수 있습니다');
        }
        patch.images = b.images;
        patch.image_count = b.images.length;
      }
      if (b.id) {
        if (!canEdit(await one())) throw new Fail('접수 상태인 내 요청만 고칠 수 있습니다', 403);
        await db('PATCH', `wb_feedback?id=eq.${b.id}`, patch);
        return { ok: true };
      }
      if (!owner) throw new Fail('다시 입장한 뒤 시도해 주세요');
      const recent = await db('GET', `wb_feedback?created_at=gt.${q(new Date(nowMs - HOUR).toISOString())}&select=id`);
      if (recent.length >= 30) throw new Fail('접수가 몰려 있습니다. 조금 뒤 다시 시도해 주세요', 429);
      const author = typeof b.author === 'string' ? b.author.trim().slice(0, 20) : '';
      const name = author || (admin ? '관리자' : '길드원');
      await db('POST', 'wb_feedback', [{ ...patch, author: name, owner_hash: owner, by_admin: admin }]);
      // 처리 담당자의 개인 디스코드로 알림 (실패해도 접수는 그대로 둔다)
      try {
        const set = await db('GET', 'wb_settings?key=in.(fb_webhook,fb_mention)&select=key,value');
        const hook = hookUrl((set.find((x: any) => x.key === 'fb_webhook')?.value || '') as string);
        const who = (set.find((x: any) => x.key === 'fb_mention')?.value || '') as string;
        const ping = /^\d{17,20}$/.test(who) ? who : '';
        if (hook) {
          const link = typeof b.link === 'string' && /^https:\/\/[^\s]{1,200}$/.test(b.link) ? '\n' + b.link : '';
          const content = `${ping ? `<@${ping}> ` : ''}**불편사항 접수** · ${name}${patch.image_count ? ` · 캡쳐 ${patch.image_count}` : ''}\n**${title}**\n${body.slice(0, 500)}${link}`;
          await fetch(hook.toString(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: content.slice(0, 1900), allowed_mentions: { parse: [], users: ping ? [ping] : [] } }) });
        }
      } catch (e) {
        console.error('fb hook', e);
      }
      return { ok: true };
    }
    if (action === 'feedback_status') {
      // 처리 상태 바꾸기 (관리자)
      needAdmin();
      if (!['접수', '진행중', '완료'].includes(b.status)) throw new Fail('상태를 확인해 주세요');
      const row = await one();
      await db('PATCH', `wb_feedback?id=eq.${b.id}`, { status: b.status, updated_at: new Date().toISOString() });
      // 완료로 바꾸면 요청한 사람(등록해 둔 디스코드 사용자)에게 봇이 DM으로 알린다. 실패해도 상태 변경은 그대로 둔다
      let dm = 'none';
      if (b.status === '완료' && row.status !== '완료') {
        const to = ((await db('GET', 'wb_settings?key=eq.fb_done_dm&select=value'))[0]?.value || '') as string;
        const bot = env('DISCORD_BOT_TOKEN').trim().replace(/^bot\s+/i, '');
        if (/^\d{17,20}$/.test(to) && bot) {
          dm = 'failed';
          try {
            const headers = { authorization: 'Bot ' + bot, 'content-type': 'application/json' };
            const ch = await fetch('https://discord.com/api/v10/users/@me/channels', { method: 'POST', headers, body: JSON.stringify({ recipient_id: to }) });
            const chan = ch.ok ? await ch.json() : null;
            if (chan?.id) {
              const content = `요청하신 **${row.title}** 건 처리가 완료됐습니다.`;
              const r = await fetch(`https://discord.com/api/v10/channels/${chan.id}/messages`, { method: 'POST', headers, body: JSON.stringify({ content: content.slice(0, 1900), allowed_mentions: { parse: [] } }) });
              if (r.ok) dm = 'sent';
              else console.error('fb dm', r.status);
            } else console.error('fb dm channel', ch.status);
          } catch (e) {
            console.error('fb dm', e);
          }
        }
      }
      return { ok: true, dm };
    }
    if (action === 'feedback_hook') {
      // 접수 알림을 받을 디스코드 웹후크 등록·해제 (관리자)
      needAdmin();
      const raw = typeof b.url === 'string' ? b.url.trim() : '';
      if (!raw) {
        await db('DELETE', 'wb_settings?key=eq.fb_webhook');
        return { ok: true };
      }
      const u = raw.length <= 300 ? hookUrl(raw) : null;
      if (!u) throw new Fail('디스코드 웹후크 주소가 아닙니다. 채널의 연동 → 웹후크에서 복사한 주소를 넣어 주세요');
      const r = await fetch(u.origin + u.pathname, { headers: { accept: 'application/json' } });
      if (r.status === 401 || r.status === 403 || r.status === 404) throw new Fail('디스코드에서 찾을 수 없는 웹후크 주소입니다. 다시 복사해 주세요');
      if (!r.ok) throw new Fail('디스코드 확인에 실패했습니다 (' + r.status + '). 조금 뒤 다시 시도해 주세요', 502);
      await setSetting('fb_webhook', u.toString());
      return { ok: true };
    }
    if (action === 'feedback_mention' || action === 'feedback_done_dm') {
      // 접수 알림에서 멘션할 사용자, 완료했을 때 DM을 받을 사용자의 디스코드 ID (관리자). 비우면 쓰지 않는다
      needAdmin();
      const key = action === 'feedback_mention' ? 'fb_mention' : 'fb_done_dm';
      const id = typeof b.id === 'string' ? b.id.trim() : '';
      if (!id) {
        await db('DELETE', `wb_settings?key=eq.${key}`);
        return { ok: true };
      }
      if (!/^\d{17,20}$/.test(id)) throw new Fail('디스코드 사용자 ID는 숫자 17~20자리입니다. 이름(@아이디)이 아니라 "사용자 ID 복사"로 나오는 숫자를 넣어 주세요');
      await setSetting(key, id);
      return { ok: true };
    }
    if (action === 'feedback_delete') {
      if (!admin && !canEdit(await one())) throw new Fail('접수 상태인 내 요청만 지울 수 있습니다', 403);
      if (admin) await one();
      await db('DELETE', `wb_feedback?id=eq.${b.id}`);
      return { ok: true };
    }
    throw new Fail('알 수 없는 요청입니다', 404);
  }

  const st = await getSettings();
  const guilds = guildNames(st);
  const w = await targetWeek(nowMs);
  const baseDays = await weekDays(w.week_start, st);
  // 관리자가 일정을 정해 뒀으면 그대로(이번 주만 정한 것이 먼저), 아니면 화요일만 열고 금·일은 닫아 둔다
  const offKey = 'days_off_' + w.week_start;
  const offs = offKey in st ? st[offKey].split(',').filter(Boolean) : baseDays.slice(0, 2).map((d) => d.date);
  const schedKey = 'sched_' + w.week_start;
  const sched = parseSched(st[schedKey]) || parseSched(st.sched_default);
  const allDays = baseDays.map((d, i) => {
    const hours: number[] = sched ? sched[DKEY[i]] : offs.includes(d.date) ? [] : hoursBetween(d.from, d.to);
    return { ...d, hours, off: !hours.length, ...(hours.length ? { from: hours[0], to: hours[hours.length - 1] } : {}) };
  });
  const days = allDays.filter((d) => !d.off);
  // 마감은 가장 빠른 신청일 전날 23:59 (관리자가 마감을 직접 바꾼 주는 그 값을 둔다)
  const manualKey = 'deadline_manual_' + w.week_start;
  if (!st[manualKey] && days.length) {
    const auto = dayBeforeEnd(days[0].date);
    if (w.deadline !== auto && Date.parse(w.deadline) !== Date.parse(auto)) {
      await db('PATCH', `wb_weeks?week_start=eq.${w.week_start}`, { deadline: auto });
      w.deadline = auto;
    }
  }
  const open = openSlots(days);
  const closed = isClosed(w, nowMs);
  const signupsOf = () => db('GET', `wb_signups?week_start=eq.${w.week_start}&order=created_at.asc`);
  const patchWeek = (patch: Record<string, unknown>) =>
    db('PATCH', `wb_weeks?week_start=eq.${w.week_start}`, { ...patch, updated_at: new Date().toISOString() });

  if (action === 'state') {
    const rows = await signupsOf();
    return {
      role,
      now: nowMs,
      guilds,
      week: {
        start: w.week_start,
        label: weekLabel(w.week_start),
        deadline: w.deadline,
        closed,
        days,
        ...(admin ? { allDays, schedOnce: !!parseSched(st[schedKey]), schedDefault: parseSched(st.sched_default) || { fri: [], sun: [], tue: [20, 21] } } : {}),
        confirmed: w.confirmed_day ? { date: w.confirmed_day, hour: w.confirmed_hour } : null,
        published: w.published,
        opener: w.opener,
        gather: w.gather,
      },
      signups: rows.map((s: any) => pub(s, admin, open)),
      builds: buildsOf(st),
      layout: admin || w.published ? w.layout : null,
      ...(admin ? { discord: !!hookOf(st), discordTail: (hookUrl(hookOf(st))?.pathname || '').slice(-4) } : {}),
    };
  }

  if (action === 'lookup') {
    if (!validName(b.name)) throw new Fail('캐릭터 이름을 확인해 주세요');
    const roster = await getRoster(b.name, 2 * 60000, b.all ? 20 : 8);
    const mine = (await db('GET', `wb_signups?week_start=eq.${w.week_start}&roster_key=eq.${q(roster.roster_key)}`))[0];
    return { rosterKey: roster.roster_key, chars: roster.data.chars, more: roster.data.more, low: roster.data.low, guilds, mine: mine ? pub(mine, true, open) : null };
  }

  if (action === 'signup') {
    if (closed && !admin) throw new Fail('신청이 마감되었습니다', 403);
    if (!validName(b.name)) throw new Fail('캐릭터를 골라 주세요');
    let roster = await getRoster(b.name, 30 * 60000);
    if (!roster.data.chars.some((c: any) => c.nick === b.name)) roster = await getRoster(b.name, 30 * 60000, 20);
    // 직각 정보를 담기 전에 저장해 둔 목록이면 다시 조회한다
    if (roster.data.chars.some((c: any) => c.nick === b.name && !c.ark)) roster = await fetchRoster(b.name, roster.data.chars.length);
    const chars: any[] = roster.data.chars;
    const me = chars.find((c) => c.nick === b.name);
    if (!me) throw new Fail('신청할 수 없는 캐릭터입니다');
    if (me.guild !== guilds.main && me.guild !== guilds.sub) {
      throw new Fail(`길드가 '${me.guild || '없음'}'(으)로 확인됩니다. ${guilds.main}·${guilds.sub} 길드원만 신청할 수 있습니다`, 403);
    }
    const sRole = me.sup && b.role !== 'D' ? 'S' : 'D';
    let alt: any = null;
    if (sRole === 'D' && b.alt) {
      alt = chars.find((c) => c.nick === b.alt && c.sup && c.nick !== me.nick);
      if (!alt) throw new Fail('서포터 대체 캐릭터를 확인해 주세요');
    }
    const slots = Array.isArray(b.slots) ? [...new Set(b.slots as string[])].filter((x) => open.includes(x)) : [];
    if (!slots.length) throw new Fail('가능한 시간을 하나 이상 골라 주세요');
    const row = {
      week_start: w.week_start,
      roster_key: roster.roster_key,
      char_name: me.nick,
      class_name: me.cls,
      role: sRole,
      combat_power: me.cp,
      item_level: me.ilvl,
      guild: me.guild,
      alt_name: alt ? alt.nick : null,
      alt_class: alt ? alt.cls : null,
      alt_power: alt ? alt.cp : null,
      ark_title: me.ark?.title || null,
      ark_nodes: me.ark?.nodes || [],
      slots,
      updated_at: new Date().toISOString(),
    };
    const saved = await db('POST', 'wb_signups?on_conflict=week_start,roster_key', [row], 'resolution=merge-duplicates,return=representation');
    return { ok: true, signup: pub(saved[0], true, open) };
  }

  if (action === 'cancel') {
    if (closed && !admin) throw new Fail('신청이 마감되어 취소할 수 없습니다. 관리자에게 알려 주세요', 403);
    if (typeof b.rosterKey !== 'string' || !b.rosterKey) throw new Fail('신청 내역을 찾을 수 없습니다');
    await db('DELETE', `wb_signups?week_start=eq.${w.week_start}&roster_key=eq.${q(b.rosterKey)}`);
    return { ok: true };
  }

  // ----- 아래는 관리자 전용 -----
  needAdmin();

  if (action === 'confirm') {
    const key = `${b.date}/${b.hour}`;
    if (!open.includes(key)) throw new Fail('열려 있지 않은 시간입니다');
    const same = w.confirmed_day === b.date && w.confirmed_hour === b.hour;
    await patchWeek(same ? {} : { confirmed_day: b.date, confirmed_hour: b.hour, layout: null, published: false });
    return { ok: true };
  }
  if (action === 'unconfirm') {
    await patchWeek({ confirmed_day: null, confirmed_hour: null, layout: null, published: false });
    return { ok: true };
  }
  if (action === 'save_layout') {
    const L = b.layout;
    const okIds = (a: unknown) => Array.isArray(a) && a.length <= 80 && a.every((x) => typeof x === 'string' && x.length <= 40);
    if (!L || !Array.isArray(L.parties) || L.parties.length > 12 || !L.parties.every((p: unknown) => okIds(p) && (p as unknown[]).length <= 4) || !okIds(L.wait) || !okIds(L.conv || [])) {
      throw new Fail('편성 내용을 저장할 수 없습니다');
    }
    await patchWeek({ layout: { parties: L.parties, wait: L.wait, conv: L.conv || [], syn: L.syn !== false } });
    return { ok: true };
  }
  if (action === 'publish') {
    if (b.on && !w.layout) throw new Fail('편성을 먼저 저장해 주세요');
    await patchWeek({ published: !!b.on });
    return { ok: true };
  }
  if (action === 'set_meta') {
    const patch: Record<string, unknown> = {};
    if (typeof b.opener === 'string') patch.opener = b.opener.slice(0, 20);
    if (typeof b.gather === 'string') patch.gather = b.gather.slice(0, 40);
    if (typeof b.deadline === 'string' && !isNaN(Date.parse(b.deadline))) {
      patch.deadline = new Date(Date.parse(b.deadline)).toISOString();
      await setSetting(manualKey, '1');
    }
    await patchWeek(patch);
    return { ok: true };
  }
  if (action === 'set_day') {
    // 신청 받을 날짜 고르기 (금·일·화 가운데)
    const d = allDays.find((x) => x.date === b.date);
    if (!d) throw new Fail('이번 주 날짜가 아닙니다');
    const next = b.on ? offs.filter((x) => x !== d.date) : [...new Set([...offs, d.date])];
    if (!b.on && w.confirmed_day === d.date) throw new Fail('확정한 날짜는 닫을 수 없습니다. 확정을 먼저 취소해 주세요');
    if (next.length >= allDays.length) throw new Fail('하루는 열어 두어야 합니다');
    await setSetting(offKey, next.join(','));
    // 날짜를 바꾸면 마감도 다시 '가장 빠른 신청일 전날'로 맞춘다
    if (st[manualKey]) await db('DELETE', `wb_settings?key=eq.${manualKey}`);
    const left = allDays.filter((x) => !next.includes(x.date));
    await patchWeek({ deadline: dayBeforeEnd(left[0].date) });
    return { ok: true };
  }
  if (action === 'set_schedule') {
    // 신청 받을 날짜·시간 정하기. scope: now(이번 주부터) · next(다음 주부터), once: 이번 주만
    const next = cleanSched(b.days);
    if (!next) throw new Fail('일정을 확인해 주세요');
    if (!DKEY.some((k) => next[k].length)) throw new Fail('하루는 열어 두어야 합니다');
    if (b.scope === 'next') {
      // 이번 주는 지금 일정 그대로 묶어 두고, 다음 주부터 새 일정을 쓴다
      const cur: Record<string, number[]> = {};
      allDays.forEach((d, i) => { cur[DKEY[i]] = d.hours; });
      await setSetting(schedKey, JSON.stringify(cur));
      await setSetting('sched_default', JSON.stringify(next));
      return { ok: true };
    }
    if (w.confirmed_day) {
      const i = allDays.findIndex((d) => d.date === w.confirmed_day);
      if (i < 0 || !next[DKEY[i]].includes(w.confirmed_hour)) throw new Fail('확정한 시간은 닫을 수 없습니다. 확정을 먼저 취소해 주세요');
    }
    if (b.once) await setSetting(schedKey, JSON.stringify(next));
    else {
      await setSetting('sched_default', JSON.stringify(next));
      if (schedKey in st) await db('DELETE', `wb_settings?key=eq.${schedKey}`);
    }
    // 일정을 바꾸면 마감도 다시 '가장 빠른 신청일 전날'로 맞춘다
    if (st[manualKey]) await db('DELETE', `wb_settings?key=eq.${manualKey}`);
    const first = allDays.find((_d, i) => next[DKEY[i]].length)!;
    await patchWeek({ deadline: dayBeforeEnd(first.date) });
    return { ok: true };
  }
  if (action === 'holiday') {
    const d = allDays.find((x) => x.date === b.date);
    if (!d || d.dow === '일') throw new Fail('평일만 공휴일로 바꿀 수 있습니다');
    if (b.on) await db('POST', 'wb_holidays', [{ day: b.date, name: '공휴일' }], 'resolution=ignore-duplicates');
    else await db('DELETE', `wb_holidays?day=eq.${b.date}`);
    return { ok: true };
  }
  if (action === 'set_discord') {
    // 관리자가 사이트에서 웹후크 주소를 등록·변경·해제한다
    const raw = typeof b.url === 'string' ? b.url.trim() : '';
    if (!raw) {
      await db('DELETE', 'wb_settings?key=eq.discord_webhook');
      return { ok: true, discord: !!env('DISCORD_WEBHOOK_URL') };
    }
    const u = raw.length <= 300 ? hookUrl(raw) : null;
    if (!u) throw new Fail('디스코드 웹후크 주소가 아닙니다. 채널의 연동 → 웹후크에서 복사한 주소를 넣어 주세요');
    // 살아 있는 웹후크인지 디스코드에 확인한다 (채널에 글은 올라가지 않음)
    const r = await fetch(u.origin + u.pathname, { headers: { accept: 'application/json' } });
    if (r.status === 401 || r.status === 403 || r.status === 404) throw new Fail('디스코드에서 찾을 수 없는 웹후크 주소입니다. 다시 복사해 주세요');
    if (!r.ok) throw new Fail('디스코드 확인에 실패했습니다 (' + r.status + '). 조금 뒤 다시 시도해 주세요', 502);
    const info = await r.json().catch(() => ({}));
    await setSetting('discord_webhook', u.toString());
    return { ok: true, discord: true, name: typeof info?.name === 'string' ? info.name.slice(0, 80) : '' };
  }
  if (action === 'discord_send') {
    // 등록해 둔 디스코드 웹후크(월드보스 채널)로 글을 보낸다
    const target = hookUrl(hookOf(st));
    if (!hookOf(st)) throw new Fail('디스코드 웹후크 주소가 아직 등록되지 않았습니다');
    if (!target) throw new Fail('등록된 디스코드 웹후크 주소를 확인해 주세요');
    target.searchParams.set('wait', 'true');
    const text = typeof b.text === 'string' ? b.text.trim() : '';
    if (!text || text.length > 6000) throw new Fail('보낼 내용을 확인해 주세요');
    // 디스코드는 한 번에 2000자까지라 줄 단위로 나눠 보낸다
    const parts: string[] = [];
    let cur = '';
    for (const line of text.split('\n')) {
      const piece = line.slice(0, 1900);
      if (cur && (cur + '\n' + piece).length > 1900) { parts.push(cur); cur = piece; }
      else cur = cur ? cur + '\n' + piece : piece;
    }
    if (cur) parts.push(cur);
    for (const content of parts) {
      // 닉네임에 @가 섞여 있어도 아무도 호출되지 않게 한다
      const r = await fetch(target.toString(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content, allowed_mentions: { parse: [] } }) });
      if (r.status === 401 || r.status === 403 || r.status === 404) throw new Fail('디스코드 웹후크 주소가 맞지 않거나 삭제되었습니다', 502);
      if (r.status === 429) throw new Fail('디스코드 전송이 잠시 막혔습니다. 조금 뒤 다시 시도해 주세요', 429);
      if (!r.ok) throw new Fail('디스코드 전송에 실패했습니다 (' + r.status + ')', 502);
    }
    return { ok: true, sent: parts.length };
  }
  if (action === 'refresh_power') {
    // 신청해 둔 캐릭터의 전투력을 지금 기준으로 다시 불러온다 (ids를 주면 그 신청만)
    const want: string[] | null = Array.isArray(b.ids) ? b.ids.filter((x: unknown) => typeof x === 'string').slice(0, 120) : null;
    // 오래전에 조회한 신청부터: 한도에 걸려 멈춰도 다시 누르면 남은 사람부터 이어진다
    const rows: any[] = (await signupsOf()).filter((s: any) => !want || want.includes(s.id))
      .sort((x: any, y: any) => String(x.updated_at).localeCompare(String(y.updated_at)));
    const changed: any[] = [];
    const failed: string[] = [];
    const touched: any[] = [];
    let limited = false;
    const profile = (name: string) => la('/armories/characters/' + q(name) + '/profiles');
    for (let i = 0; i < rows.length && !limited; i += 8) {
      await Promise.all(rows.slice(i, i + 8).map(async (s: any) => {
        try {
          const [arm, a] = await Promise.all([armory(s.char_name), s.alt_name ? profile(s.alt_name) : Promise.resolve(null)]);
          const p = arm.prof;
          const cp = num(p?.CombatPower);
          if (!cp) { failed.push(s.char_name); return; }
          const next = { ...s, combat_power: cp, updated_at: new Date().toISOString() };
          if (num(p.ItemAvgLevel)) next.item_level = num(p.ItemAvgLevel);
          if (arm.ark.title || arm.ark.nodes.length) { next.ark_title = arm.ark.title || null; next.ark_nodes = arm.ark.nodes; }
          if (p.GuildName === guilds.main || p.GuildName === guilds.sub) next.guild = p.GuildName;
          if (Math.round(+s.combat_power) !== Math.round(cp)) changed.push({ id: s.id, nick: s.char_name, before: +s.combat_power, after: cp });
          const altCp = num(a?.CombatPower);
          if (s.alt_name && altCp) {
            next.alt_power = altCp;
            if (Math.round(+s.alt_power) !== Math.round(altCp)) changed.push({ id: s.id, nick: s.alt_name, before: +s.alt_power, after: altCp });
          }
          touched.push(next);
        } catch (e) {
          // 조회 한도에 걸리면 거기서 멈추고, 그때까지 받은 것만 반영한다
          if (e instanceof Fail && e.status === 429) limited = true;
          else if (e instanceof Fail && e.status >= 500 && !touched.length && !failed.length) throw e;
          else failed.push(s.char_name);
        }
      }));
    }
    if (touched.length) await db('POST', 'wb_signups', touched, 'resolution=merge-duplicates');
    return { ok: true, total: rows.length, checked: touched.length, changed, failed, limited };
  }
  if (action === 'set_builds') {
    // 직업별 직각 설정 저장. reset이면 기본값으로 되돌린다
    if (b.reset) {
      await db('DELETE', 'wb_settings?key=eq.builds');
      return { ok: true, builds: DEFAULT_BUILDS };
    }
    const next = cleanBuilds(b.builds);
    if (!next) throw new Fail('직업 설정을 확인해 주세요. 직업은 비워 둘 수 없고, 직각 20자 · 구분 4자 · 줄임말 8자까지입니다');
    await setSetting('builds', JSON.stringify(next));
    return { ok: true, builds: next };
  }
  if (action === 'remove_signup') {
    if (typeof b.id !== 'string' || !/^[0-9a-f-]{36}$/.test(b.id)) throw new Fail('신청 내역을 찾을 수 없습니다');
    await db('DELETE', `wb_signups?id=eq.${b.id}&week_start=eq.${w.week_start}`);
    return { ok: true };
  }
  throw new Fail('알 수 없는 요청입니다', 404);
}

async function handler(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  try {
    let body: any = {};
    if (req.method === 'GET') body = { action: new URL(req.url).searchParams.get('action') || 'health' };
    else body = await req.json().catch(() => ({}));
    if (req.method === 'GET' && body.action !== 'health') throw new Fail('알 수 없는 요청입니다', 404);
    const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
    return json(await handle(body || {}, ip));
  } catch (e) {
    if (e instanceof Fail) return json({ error: e.message }, e.status);
    console.error('wb', e);
    return json({ error: '처리 중 문제가 생겼습니다' }, 500);
  }
}

const D = (globalThis as any).Deno;
if (D && typeof D.serve === 'function') D.serve(handler);

export { handler, DEFAULT_BUILDS, cycleStart, kstAt, addDays, defaultDeadline, weekLabel, hashPw, verifyPw };
