// 화면 검증용 로컬 서버: 실제 서버 처리 코드를 가짜 저장소 위에서 돌리고, 사이트 파일을 그대로 내준다.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { install, tables, lostark, discord } from './fake.mjs';
install();
process.env.ADMIN_PASSWORD = 'local-admin-test';
process.env.MEMBER_PASSWORD = 'local-member-test';
process.env.DISCORD_WEBHOOK_URL = ''; // 웹후크 주소는 화면에서 등록해 본다
const api = await import('../supabase/functions/wb/index.ts');
const ROOT = path.resolve(import.meta.dirname, '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

// 시각 고정 (한국 시각)
let fixed = Date.parse((process.env.WB_NOW || '2026-12-30T20:00:00') + '+09:00');
Date.now = () => fixed;

// 가짜 원정대: 목업에서 쓰던 예시 53명 + 직접 신청해 볼 원정대
const raw = eval('[' + fs.readFileSync(path.join(import.meta.dirname, 'sample-signups.txt'), 'utf8') + ']');
const DATES = ['2027-01-01', '2027-01-03', '2027-01-05'];
tables.wb_holidays.push({ day: '2027-01-01', name: '신정' });
tables.wb_settings.push({ key: 'days_off_2026-12-30', value: '' });
tables.wb_weeks.push({ week_start: '2026-12-30', deadline: '2026-12-31T14:59:59.000Z', confirmed_day: null, confirmed_hour: null, layout: null, published: false, opener: '', gather: '', updated_at: new Date(fixed).toISOString() });
// 예시 신청자의 직각: 딜러는 직업의 첫째·둘째 직각을 번갈아, 한 명은 설정에 없는 직각
const arkOf = (r, i) => {
  if (r[2] !== 'D') return null;
  const names = api.DEFAULT_BUILDS.filter((x) => x.cls === r[1]).map((x) => x.name);
  return i === 3 ? '새로 나온 직각' : names[i % 2] || null;
};
raw.forEach((r, i) => {
  const slots = [...r[4]].map((b, k) => (b === '1' ? `${DATES[Math.floor(k / 10)]}/${14 + (k % 10)}` : null)).filter(Boolean)
    .filter((k) => !(k.startsWith('2027-01-05') && +k.split('/')[1] < 18));
  tables.wb_signups.push({ id: crypto.randomUUID(), week_start: '2026-12-30', roster_key: r[0], char_name: r[0], class_name: r[1], role: r[2], combat_power: r[3], item_level: 1740, guild: r[5],
    alt_name: r[6] ? r[6][0] : null, alt_class: r[6] ? r[6][1] : null, alt_power: r[6] ? r[6][2] : null, ark_title: arkOf(r, i), ark_nodes: arkOf(r, i) ? [arkOf(r, i)] : [], slots, created_at: new Date(fixed - (60 - i) * 60000).toISOString(), updated_at: new Date(fixed).toISOString() });
});
// 예시 신청자의 '지금' 전투력: 열 명에 한 명꼴로 500 올라가 있다고 가정
raw.forEach((r, i) => {
  lostark.rosters['s' + i] = [{ CharacterName: r[0], CharacterClassName: r[1], ItemAvgLevel: '1,740.00', _cp: String(r[3] + (i % 10 === 0 ? 500 : 0)), _guild: r[5], ...(arkOf(r, i) ? { _ark: arkOf(r, i) } : {}) }]
    .concat(r[6] ? [{ CharacterName: r[6][0], CharacterClassName: r[6][1], ItemAvgLevel: '1,720.00', _cp: String(r[6][2]), _guild: r[5] }] : []);
});
lostark.rosters.me = [
  { CharacterName: '내본캐소서', CharacterClassName: '소서리스', ItemAvgLevel: '1,772.50', _cp: '15,820.44', _guild: '뿌리' },
  { CharacterName: '내부캐도화가', CharacterClassName: '도화가', ItemAvgLevel: '1,745.00', _cp: '6,340.10', _guild: '뿌리' },
  { CharacterName: '내부캐바드', CharacterClassName: '바드', ItemAvgLevel: '1,731.00', _cp: '5,100.00', _guild: '거목' },
  { CharacterName: '내부캐배마', CharacterClassName: '배틀마스터', ItemAvgLevel: '1,721.67', _cp: '2,905.00', _guild: '거목' },
  { CharacterName: '남길드부캐', CharacterClassName: '리퍼', ItemAvgLevel: '1,710.00', _cp: '2,100.00', _guild: '다른길드' },
  { CharacterName: '저렙부캐', CharacterClassName: '버서커', ItemAvgLevel: '1,690.00', _cp: '900', _guild: '뿌리' },
];
lostark.rosters.big = Array.from({ length: 11 }, (_, i) => ({ CharacterName: '부캐' + String.fromCharCode(0xac00 + i), CharacterClassName: i === 10 ? '도화가' : '버서커', ItemAvgLevel: String(1790 - i * 5), _cp: String(9000 - i * 100), _guild: '뿌리' }));

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://localhost');
    if (u.pathname === '/wb') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const r = await api.handler(new Request('http://localhost/wb' + u.search, { method: req.method, headers: { 'x-forwarded-for': '127.0.0.1' }, body: ['GET', 'OPTIONS'].includes(req.method) ? undefined : Buffer.concat(chunks) }));
      res.writeHead(r.status, Object.fromEntries(r.headers));
      res.end(Buffer.from(await r.arrayBuffer()));
      return;
    }
    if (u.pathname === '/__test') { // 검증 전용: 시각 바꾸기·저장 내용 들여다보기
      if (u.searchParams.get('now')) fixed = Date.parse(u.searchParams.get('now') + '+09:00');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ now: fixed, week: tables.wb_weeks, signups: tables.wb_signups.length, sessions: tables.wb_sessions.map((s) => s.role), settings: tables.wb_settings.map((s) => s.key), discord: discord.sent.map((x) => x.content), feedback: tables.wb_feedback.map((f) => ({ title: f.title, status: f.status, image_count: f.image_count, author: f.author })) }));
      return;
    }
    const file = path.join(ROOT, u.pathname === '/' ? 'index.html' : u.pathname);
    if (!file.startsWith(ROOT) || !TYPES[path.extname(file)] || !fs.existsSync(file)) { res.writeHead(404); res.end('없음'); return; }
    let body = fs.readFileSync(file);
    // 검증할 때만 서버 주소를 이 컴퓨터로 돌린다
    if (file.endsWith('index.html')) body = Buffer.from(body.toString().replace('<script src="logic.js', '<script>window.WB_API = "/wb";</script><script src="logic.js'));
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)], 'cache-control': 'no-store' });
    res.end(body);
  } catch (e) { res.writeHead(500); res.end(String(e)); }
});
server.listen(+process.env.PORT || 4173, '127.0.0.1', () => console.log('준비됨 http://localhost:' + (process.env.PORT || 4173)));
