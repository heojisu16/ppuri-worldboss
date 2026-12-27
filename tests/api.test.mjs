// 서버 기능 검증: 가짜 저장소·가짜 로스트아크 API 위에서 실제 처리 코드를 그대로 돌린다.
import { install, tables, lostark, discord } from './fake.mjs';
install();
const api = await import('../supabase/functions/wb/index.ts');

let pass = 0;
let fail = 0;
const ok = (cond, label) => { if (cond) pass++; else { fail++; console.log('  ✗ ' + label); } };
const eq = (a, b, label) => ok(JSON.stringify(a) === JSON.stringify(b), `${label} → 실제 ${JSON.stringify(a)} / 기대 ${JSON.stringify(b)}`);
const call = async (body, ip = '1.1.1.1') => {
  const r = await api.handler(new Request('http://fn.test/wb', { method: 'POST', headers: { 'x-forwarded-for': ip }, body: JSON.stringify(body) }));
  return { status: r.status, ...(await r.json()) };
};
const realNow = Date.now;
const at = (kst) => { const ms = Date.parse(kst + '+09:00'); Date.now = () => ms; };

// 가짜 게임 데이터
lostark.rosters.me = [
  { CharacterName: '새벽감자', CharacterClassName: '소서리스', ItemAvgLevel: '1,772.50', _cp: '15,820.44', _guild: '뿌리' },
  { CharacterName: '감자도화가', CharacterClassName: '도화가', ItemAvgLevel: '1,745.00', _cp: '6,340.10', _guild: '뿌리' },
  { CharacterName: '감자배마', CharacterClassName: '배틀마스터', ItemAvgLevel: '1,721.67', _cp: '2,905.00', _guild: '거목' },
  { CharacterName: '감자버서커', CharacterClassName: '버서커', ItemAvgLevel: '1,690.00', _cp: '900', _guild: '뿌리' },
];
lostark.rosters.sup = [{ CharacterName: '노래하는고래', CharacterClassName: '바드', ItemAvgLevel: '1,760.00', _cp: '14,900', _guild: '뿌리' }];
lostark.rosters.other = [{ CharacterName: '남의길드원', CharacterClassName: '리퍼', ItemAvgLevel: '1,750.00', _cp: '9,000', _guild: '다른길드' }];
tables.wb_holidays.push({ day: '2027-01-01', name: '신정' });

console.log('1. 날짜 계산');
eq(api.cycleStart(Date.parse('2026-12-27T22:30:00+09:00')), '2026-12-23', '일요일 밤은 12/23 주');
eq(api.cycleStart(Date.parse('2026-12-30T05:59:00+09:00')), '2026-12-23', '수요일 05:59는 아직 지난주');
eq(api.cycleStart(Date.parse('2026-12-30T06:00:00+09:00')), '2026-12-30', '수요일 06:00부터 새 주');
eq(api.defaultDeadline('2026-12-30'), '2026-12-31T14:59:59.000Z', '기본 마감은 목요일 23:59:59');
eq(api.weekLabel('2026-12-30'), '1월 1주차', '주차 이름');

at('2026-12-27T22:30:00');
console.log('2. 점검·입장');
let r = await call({ action: 'health' });
eq([r.ok, r.secrets, r.lostark], [true, { api: true, admin: true, member: true, discord: true }, 'ok'], '점검');
r = await call({ action: 'login', password: '틀린값' });
eq([r.status, r.error], [401, '비밀번호가 맞지 않습니다'], '틀린 비밀번호');
r = await call({ action: 'state', token: 'x'.repeat(40) });
eq(r.status, 401, '입장 없이 조회 불가');
const member = (await call({ action: 'login', password: 'member-first' }));
eq(member.role, 'member', '길드원 입장');
const admin = (await call({ action: 'login', password: 'admin-first' }));
eq(admin.role, 'admin', '관리자 입장');
ok(!tables.wb_sessions.some((s) => s.token_hash === member.token), '입장표는 원문이 아니라 해시로 저장');
const M = member.token;
const A = admin.token;

console.log('3. 주차·시간대');
r = await call({ action: 'state', token: M });
eq([r.week.start, r.week.label, r.week.deadline, r.week.closed], ['2026-12-30', '1월 1주차', '2026-12-31T14:59:59.000Z', false], '다음 주(12/30) 신청으로 열림');
eq(r.week.days.map((d) => `${d.dow} ${d.md} ${d.kind} ${d.from}~${d.to}`), ['금 1/1 공휴일 14~23', '일 1/3 주말 14~23', '화 1/5 평일 18~23'], '요일별 여는 시간');
eq(r.guilds, { main: '뿌리', sub: '거목' }, '길드 이름');

console.log('4. 캐릭터 불러오기');
r = await call({ action: 'lookup', token: M, name: '새벽감자' });
eq(r.chars.map((c) => `${c.nick}/${c.cls}/${c.ilvl}/${c.cp}/${c.guild}/${c.sup}`), ['새벽감자/소서리스/1772.5/15820.44/뿌리/false', '감자도화가/도화가/1745/6340.1/뿌리/true', '감자배마/배틀마스터/1721.67/2905/거목/false'], '원정대 목록');
eq([r.low, r.more, r.rosterKey, r.mine], [1, 0, '감자도화가', null], '1700 미만 1개 제외');
const callsBefore = lostark.calls;
await call({ action: 'lookup', token: M, name: '감자배마' });
eq(lostark.calls, callsBefore, '2분 안에 다시 부르면 게임 서버를 또 부르지 않음');
r = await call({ action: 'lookup', token: M, name: '없는캐릭터' });
eq([r.status, r.error], [404, '캐릭터를 찾을 수 없습니다'], '없는 캐릭터');
r = await call({ action: 'lookup', token: M, name: "a'; drop" });
eq(r.status, 400, '이상한 이름은 거절');

lostark.rosters.big = Array.from({ length: 11 }, (_, i) => ({ CharacterName: '부캐' + String.fromCharCode(0xac00 + i), CharacterClassName: i === 10 ? '도화가' : '버서커', ItemAvgLevel: String(1790 - i * 5), _cp: String(9000 - i * 100), _guild: '뿌리' }));
r = await call({ action: 'lookup', token: M, name: '부캐가' });
eq([r.chars.length, r.more], [8, 3], '아이템 레벨 높은 8개만 먼저');
r = await call({ action: 'lookup', token: M, name: '부캐가', all: true });
eq([r.chars.length, r.more, r.chars[10].sup], [11, 0, true], '더 보기로 나머지까지');
tables.wb_rosters = tables.wb_rosters.filter((x) => x.roster_key !== '부캐가');
r = await call({ action: 'signup', token: M, name: '부캐' + String.fromCharCode(0xac00 + 10), slots: ['2027-01-01/20'] });
eq([r.status, r.signup && r.signup.role], [200, 'S'], '목록 뒤쪽 캐릭터도 신청 가능');
await call({ action: 'cancel', token: M, rosterKey: '부캐가' });
eq(tables.wb_signups.length, 0, '신청 취소');

console.log('5. 신청');
r = await call({ action: 'signup', token: M, name: '새벽감자', role: 'S', alt: '감자도화가', slots: ['2027-01-01/21', '2027-01-01/22', '2027-01-05/17', '2027-01-03/21', '엉뚱'] });
eq([r.status, r.signup.role, r.signup.alt, r.signup.slots, r.signup.guild, r.signup.cp], [200, 'D', { nick: '감자도화가', cls: '도화가', cp: 6340.1 }, ['2027-01-01/21', '2027-01-01/22', '2027-01-03/21'], '뿌리', 15820.44], '딜러 신청(서포터 직업이 아니면 딜러 고정, 닫힌 시간 제외)');
r = await call({ action: 'signup', token: M, name: '감자도화가', role: 'S', alt: '감자도화가', slots: ['2027-01-01/21'] });
eq([r.signup.role, r.signup.alt, r.signup.nick], ['S', null, '감자도화가'], '같은 원정대로 다시 신청하면 덮어씀');
eq(tables.wb_signups.length, 1, '원정대당 신청 1건');
r = await call({ action: 'signup', token: M, name: '감자배마', slots: ['2027-01-01/21'] });
eq([r.signup.guild, r.signup.role], ['거목', 'D'], '거목 캐릭터 신청');
r = await call({ action: 'signup', token: M, name: '감자버서커', slots: ['2027-01-01/21'] });
eq(r.status, 400, '1700 미만 캐릭터는 신청 불가');
r = await call({ action: 'signup', token: M, name: '남의길드원', slots: ['2027-01-01/21'] });
eq([r.status, r.error], [403, "길드가 '다른길드'(으)로 확인됩니다. 뿌리·거목 길드원만 신청할 수 있습니다"], '다른 길드는 거절');
r = await call({ action: 'signup', token: M, name: '노래하는고래', slots: [] });
eq(r.error, '가능한 시간을 하나 이상 골라 주세요', '시간 없이 신청 불가');
r = await call({ action: 'signup', token: M, name: '노래하는고래', slots: ['2027-01-01/21', '2027-01-05/20'] });
eq(r.signup.role, 'S', '서포터 직업은 기본 서포터');
r = await call({ action: 'lookup', token: M, name: '새벽감자' });
eq(r.mine && r.mine.nick, '감자배마', '불러오면 내 신청 내역이 함께 옴');

console.log('6. 조회 권한');
r = await call({ action: 'state', token: M });
eq([r.signups.length, 'slots' in r.signups[0], r.layout], [2, false, null], '길드원은 가능 시간을 못 봄');
r = await call({ action: 'state', token: A });
eq([r.signups.length, r.signups[1].slots], [2, ['2027-01-01/21', '2027-01-05/20']], '관리자는 가능 시간을 봄');
const ids = r.signups.map((s) => s.id);

console.log('7. 관리자 기능');
r = await call({ action: 'confirm', token: M, date: '2027-01-01', hour: 21 });
eq(r.status, 403, '길드원은 시간 확정 불가');
r = await call({ action: 'confirm', token: A, date: '2027-01-05', hour: 15 });
eq(r.error, '열려 있지 않은 시간입니다', '평일 15시는 확정 불가');
r = await call({ action: 'holiday', token: A, date: '2027-01-05', on: true });
r = await call({ action: 'state', token: A });
eq(r.week.days[2].from, 14, '화요일을 공휴일로 바꾸면 14시부터');
await call({ action: 'holiday', token: A, date: '2027-01-05', on: false });
r = await call({ action: 'holiday', token: A, date: '2027-01-03', on: true });
eq(r.status, 400, '일요일은 공휴일 표시 대상 아님');
r = await call({ action: 'publish', token: A, on: true });
eq(r.error, '편성을 먼저 저장해 주세요', '편성 없이 공개 불가');
r = await call({ action: 'confirm', token: A, date: '2027-01-01', hour: 21 });
eq(r.ok, true, '시간 확정');
r = await call({ action: 'signup', token: M, name: '새벽감자', slots: ['2027-01-01/21'] });
eq([r.status, r.error], [403, '신청이 마감되었습니다'], '확정 뒤에는 길드원 신청 마감');
r = await call({ action: 'cancel', token: M, rosterKey: '감자도화가' });
eq(r.status, 403, '확정 뒤에는 길드원 취소 불가');
r = await call({ action: 'save_layout', token: A, layout: { parties: [[ids[0], ids[1]]], wait: [], conv: [] } });
eq(r.ok, true, '편성 저장');
r = await call({ action: 'save_layout', token: A, layout: { parties: [[1, 2, 3, 4, 5]], wait: [] } });
eq(r.status, 400, '이상한 편성은 거절');
r = await call({ action: 'state', token: M });
eq(r.layout, null, '공개 전에는 길드원에게 편성이 안 보임');
await call({ action: 'set_meta', token: A, opener: '새벽감자', gather: '20:50 그늘진 처리장' });
await call({ action: 'publish', token: A, on: true });
r = await call({ action: 'state', token: M });
eq([r.layout.parties, r.week.published, r.week.opener, r.week.confirmed], [[[ids[0], ids[1]]], true, '새벽감자', { date: '2027-01-01', hour: 21 }], '공개 뒤 길드원에게 보임');
r = await call({ action: 'confirm', token: A, date: '2027-01-01', hour: 22 });
r = await call({ action: 'state', token: A });
eq([r.week.confirmed.hour, r.layout, r.week.published], [22, null, false], '시간을 바꾸면 편성 초기화');
await call({ action: 'unconfirm', token: A });
r = await call({ action: 'state', token: M });
eq([r.week.confirmed, r.week.closed], [null, false], '확정 취소하면 다시 신청 가능');
// 디스코드로 보내기
r = await call({ action: 'discord_send', token: M, text: '안내' });
eq(r.status, 403, '길드원은 디스코드 전송 불가');
r = await call({ action: 'discord_send', token: A, text: '**뿌리 월드 보스** @everyone\n1파티 | 가 · 나' });
eq([r.ok, r.sent, discord.sent.length, discord.sent[0].content, discord.sent[0].allowed_mentions], [true, 1, 1, '**뿌리 월드 보스** @everyone\n1파티 | 가 · 나', { parse: [] }], '디스코드 전송(호출 표시는 막음)');
r = await call({ action: 'discord_send', token: A, text: Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0') + ' ' + '가'.repeat(60)).join('\n') });
eq([r.sent, discord.sent.length, discord.sent.slice(1).every((x) => x.content.length <= 1900), discord.sent.slice(1).map((x) => x.content).join('\n').split('\n').length], [3, 4, true, 60], '긴 글은 줄 단위로 나눠 전송');
r = await call({ action: 'discord_send', token: A, text: '   ' });
eq(r.status, 400, '빈 글은 거절');
discord.status = 404;
r = await call({ action: 'discord_send', token: A, text: '안내' });
eq([r.status, r.error], [502, '디스코드 웹훅 주소가 맞지 않거나 삭제되었습니다'], '웹훅이 삭제됐으면 안내');
discord.status = 200;
const hook = process.env.DISCORD_WEBHOOK_URL;
process.env.DISCORD_WEBHOOK_URL = 'https://example.com/api/webhooks/1/x';
r = await call({ action: 'discord_send', token: A, text: '안내' });
eq([r.status, r.error, discord.sent.length], [400, '등록된 디스코드 웹훅 주소를 확인해 주세요', 4], '디스코드가 아닌 주소로는 보내지 않음');
process.env.DISCORD_WEBHOOK_URL = '';
r = await call({ action: 'discord_send', token: A, text: '안내' });
eq(r.error, '디스코드 웹훅 주소가 아직 등록되지 않았습니다', '웹훅 미등록 안내');
r = await call({ action: 'state', token: A });
eq(r.discord, false, '미등록이면 관리자 화면에 알려 줌');
process.env.DISCORD_WEBHOOK_URL = hook;
r = await call({ action: 'state', token: A });
const rm = await call({ action: 'state', token: M });
eq([r.discord, 'discord' in rm], [true, false], '등록 여부는 관리자에게만');
// 전투력 다시 조회
r = await call({ action: 'refresh_power', token: M });
eq(r.status, 403, '길드원은 전투력 다시 조회 불가');
await call({ action: 'signup', token: A, name: '새벽감자', alt: '감자도화가', slots: ['2027-01-01/21'] });
lostark.rosters.me[0]._cp = '16,010.50'; lostark.rosters.me[1]._cp = '6,500'; lostark.rosters.sup[0]._cp = '14,900.4';
r = await call({ action: 'refresh_power', token: A });
eq([r.total, r.checked, r.changed.map((c) => [c.nick, c.before, c.after]), r.failed, r.limited], [2, 2, [['새벽감자', 15820.44, 16010.5], ['감자도화가', 6340.1, 6500]], [], false], '전투력 다시 조회: 바뀐 캐릭터만 알려 줌');
r = await call({ action: 'state', token: A });
eq([r.signups.length, r.signups[0].cp, r.signups[0].alt.cp, r.signups[0].slots, r.signups[0].id === ids[0], r.signups[1].cp], [2, 16010.5, 6500, ['2027-01-01/21'], true, 14900.4], '조회한 전투력만 바뀌고 신청 내용은 그대로');
tables.wb_signups[1].char_name = '없는캐릭터';
r = await call({ action: 'refresh_power', token: A, ids: [ids[1]] });
eq([r.total, r.checked, r.failed], [1, 0, ['없는캐릭터']], '조회 안 되는 캐릭터는 그대로 두고 알려 줌');
tables.wb_signups[1].char_name = '노래하는고래';
lostark.status = 429;
r = await call({ action: 'refresh_power', token: A });
eq([r.status, r.checked, r.limited], [200, 0, true], '조회 한도에 걸리면 멈추고 알려 줌');
lostark.status = 503;
r = await call({ action: 'refresh_power', token: A });
eq([r.status, r.error], [503, '로스트아크가 점검 중입니다'], '점검 중이면 그대로 안내');
lostark.status = 200;
lostark.rosters.me[0]._cp = '15,820.44'; lostark.rosters.me[1]._cp = '6,340.10'; lostark.rosters.sup[0]._cp = '14,900';
await call({ action: 'signup', token: A, name: '감자배마', slots: ['2027-01-01/21'] });
r = await call({ action: 'remove_signup', token: A, id: ids[1] });
eq(tables.wb_signups.length, 1, '관리자가 신청 삭제');

console.log('8. 비밀번호 변경');
r = await call({ action: 'change_password', token: M, target: 'member', current: 'admin-first', next: 'newmember' });
eq(r.status, 403, '길드원은 변경 불가');
r = await call({ action: 'change_password', token: A, target: 'member', current: '틀림', next: 'newmember' });
eq([r.status, r.error], [403, '현재 관리자 비밀번호가 맞지 않습니다'], '현재 관리자 비밀번호 확인');
r = await call({ action: 'change_password', token: A, target: 'member', current: 'admin-first', next: 'abc' });
eq(r.status, 400, '4자 미만 거절');
r = await call({ action: 'change_password', token: A, target: 'member', current: 'admin-first', next: 'admin-first' });
eq(r.error, '관리자와 길드원 비밀번호는 서로 달라야 합니다', '두 비밀번호가 같으면 거절');
r = await call({ action: 'change_password', token: A, target: 'member', current: 'admin-first', next: 'newmember' });
eq(r.ok, true, '길드원 비밀번호 변경');
ok(!JSON.stringify(tables.wb_settings).includes('newmember'), '비밀번호 원문은 저장하지 않음');
eq((await call({ action: 'state', token: M })).status, 401, '길드원 비밀번호가 바뀌면 기존 길드원은 다시 입장');
eq((await call({ action: 'login', password: 'member-first' })).status, 401, '옛 길드원 비밀번호는 안 됨');
eq((await call({ action: 'login', password: 'newmember' })).role, 'member', '새 길드원 비밀번호로 입장');
const A2 = (await call({ action: 'login', password: 'admin-first' })).token;
r = await call({ action: 'change_password', token: A, target: 'admin', current: 'admin-first', next: 'newadmin9' });
eq(r.ok, true, '관리자 비밀번호 변경');
eq([(await call({ action: 'state', token: A })).status, (await call({ action: 'state', token: A2 })).status], [200, 401], '바꾼 사람은 유지, 다른 관리자 입장은 끊김');
eq([(await call({ action: 'login', password: 'admin-first' })).status, (await call({ action: 'login', password: 'newadmin9' })).role], [401, 'admin'], '새 관리자 비밀번호만 통함');
r = await call({ action: 'change_password', token: A, target: 'member', current: 'newadmin9', next: 'member2nd' });
eq([(r).ok, (await call({ action: 'login', password: 'member2nd' })).role], [true, 'member'], '바꾼 관리자 비밀번호로 다시 변경 가능');

console.log('9. 입장 시도 제한');
let last;
for (let i = 0; i < 11; i++) last = await call({ action: 'login', password: 'nope' + i }, '9.9.9.9');
eq(last.status, 429, '10번 틀리면 잠시 막힘');
eq((await call({ action: 'login', password: 'member2nd' }, '8.8.8.8')).role, 'member', '다른 사람은 영향 없음');

console.log('10. 주차 넘어가기');
const M2 = (await call({ action: 'login', password: 'member2nd' }, '7.7.7.7')).token;
at('2027-01-01T10:00:00');
r = await call({ action: 'state', token: M2 });
eq([r.week.start, r.week.closed], ['2026-12-30', true], '마감 뒤에도 신청이 있으면 그 주 유지');
await call({ action: 'confirm', token: A, date: '2027-01-01', hour: 21 });
at('2027-01-01T23:30:00');
eq((await call({ action: 'state', token: M2 })).week.start, '2026-12-30', '확정 시간 직후에는 그대로');
at('2027-01-02T00:30:00');
r = await call({ action: 'state', token: M2 });
eq([r.week.start, r.week.label, r.signups.length, r.week.closed, r.week.days[0].kind], ['2027-01-06', '1월 2주차', 0, false, '평일'], '확정 시간 3시간 뒤 다음 주 신청이 열림');

console.log('11. 로스트아크 오류');
lostark.status = 429;
r = await call({ action: 'lookup', token: M2, name: '노래하는고래' });
eq([r.status, r.error], [429, '조회가 몰려 있습니다. 1분 뒤 다시 시도해 주세요'], '조회 몰림 안내');
lostark.status = 200;
process.env.LOSTARK_API_KEY = 'bearer TESTKEY';
r = await call({ action: 'lookup', token: M2, name: '노래하는고래' });
eq(r.chars.length, 1, '키 앞에 bearer를 붙여 넣어도 동작');
process.env.LOSTARK_API_KEY = 'WRONG';
at('2027-01-02T00:40:00');
r = await call({ action: 'lookup', token: M2, name: '남의길드원' });
eq(r.error, '로스트아크 API 키가 올바르지 않습니다', '키 오류 안내');

Date.now = realNow;
console.log(`\n통과 ${pass} / 실패 ${fail}`);
process.exit(fail ? 1 : 0);
