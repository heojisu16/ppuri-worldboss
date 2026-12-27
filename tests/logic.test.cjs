// 편성 규칙 검증: 목업에서 확인한 예시 53명으로 같은 결과가 나오는지 본다.
const fs = require('fs');
const L = require('../logic.js');
const raw = eval('[' + fs.readFileSync(require('path').join(__dirname, 'sample-signups.txt'), 'utf8') + ']');
const DATES = ['2027-01-01', '2027-01-03', '2027-01-05'];
const signups = raw.map((r, i) => ({
  id: 'id' + i, nick: r[0], cls: r[1], role: r[2], cp: r[3], guild: r[5],
  alt: r[6] ? { nick: r[6][0], cls: r[6][1], cp: r[6][2] } : null,
  slots: [...r[4]].map((b, k) => (b === '1' ? `${DATES[Math.floor(k / 10)]}/${14 + (k % 10)}` : null)).filter(Boolean),
}));
let pass = 0, fail = 0;
const eq = (a, b, label) => { if (JSON.stringify(a) === JSON.stringify(b)) pass++; else { fail++; console.log('  ✗ ' + label + '\n    실제 ' + JSON.stringify(a) + '\n    기대 ' + JSON.stringify(b)); } };
const SLOT = '2027-01-01/21';

const info = L.slotInfo(signups, SLOT, '뿌리');
eq([info.mainN, info.subN, info.n, info.wait.length, info.sup, info.alt, info.needSup], [35, 9, 40, 4, 9, 4, 10], '금 21시 현황');
const all = [];
DATES.forEach((d, di) => { for (let h = di === 2 ? 18 : 14; h <= 23; h++) all.push(L.slotInfo(signups, `${d}/${h}`, '뿌리')); });
eq(L.bestSlot(all).slot, SLOT, '추천 시간');

const auto = L.autoLayout(signups, SLOT, '뿌리', true);
const v = L.view(auto.layout, signups);
const names = v.parties.map((p) => p.members.map((m) => m.nick).join(','));
eq(names, [
  '노래하는고래,새벽감자,칼바람숙이,탕탕후루', '축오켜줘,불멍장인,망치든곰,창끝에별', '먹물한방울,분노조절중,소환수집사,번개발차기',
  '빛의해방자,그림자낫,주먹왕모코코,카드한장', '하프소리,방패뒤에서,여우비내려,악마의속삭임', '망치든성기사,대포한방,기모으는중,권총세자루',
  '붓끝에노을,활쏘는매,대검든소녀,환수친구', '연주초보,용포한번,차원문지기,맨주먹인파', '모코코홀나,별빛추적자,감자칼,빙결소서', '햇병아리,뉴비디트,복귀한버서커,거목지킴이',
], '자동 편성 결과가 목업과 같음');
eq([auto.moved, v.wait.map((m) => m.nick), v.stats, v.noSup], [3, ['첫걸음소서', '뉴비호크', '새싹스커', '이제시작'], { total: 40, parties: 10, sup: 10, conv: 1 }, 0], '시너지 보정 3건·대기 4명');
eq([v.parties[8].members[0].main, v.parties[8].members[0].role, v.parties[0].syn, v.parties[0].avg], ['모코코건슬', 'S', ['치적', '피증', '백헤드'], 15228], '대체 서포터·시너지·평균');
const plain = L.view(L.autoLayout(signups, SLOT, '뿌리', false).layout, signups);
eq(plain.parties[0].warn, ['직업 중복'], '보정을 끄면 1파티 소서리스 중복');

// 배치 바꾸기
const id = (nick) => signups.find((s) => s.nick === nick || (s.alt && s.alt.nick === nick)).id;
let lay = L.swap(auto.layout, id('새벽감자'), id('불멍장인'));
eq(L.view(lay, signups).parties[0].members.map((m) => m.nick), ['노래하는고래', '불멍장인', '칼바람숙이', '탕탕후루'], '파티원 맞바꾸기');
lay = L.swap(lay, id('거목지킴이'), id('첫걸음소서'));
let vv = L.view(lay, signups);
eq([vv.parties[9].members.map((m) => m.nick), vv.wait[0].nick], [['햇병아리', '뉴비디트', '복귀한버서커', '첫걸음소서'], '거목지킴이'], '대기 인원과 교체');
lay = L.toWait(lay, id('복귀한버서커'));
eq([L.view(lay, signups).parties[9].members.length, lay.wait.length], [3, 5], '대기로 내리기');
eq(L.toParty(lay, id('뉴비호크'), 0), null, '꽉 찬 파티로는 못 옮김');
lay = L.toParty(lay, id('뉴비호크'), 9);
eq([L.view(lay, signups).parties[9].members.length, lay.wait.length], [4, 4], '빈자리로 옮기기');
lay = L.swap(lay, id('노래하는고래'), id('새벽감자'));
vv = L.view(lay, signups);
eq([vv.parties[0].warn, vv.noSup], [['서폿 없음', '직업 중복'], 1], '서포터를 빼면 경고');

// 신청이 바뀐 뒤 저장된 배치 맞추기
const fewer = signups.filter((s) => s.nick !== '새벽감자');
const more = fewer.concat([{ id: 'new1', nick: '늦은신청', cls: '리퍼', role: 'D', cp: 5000, guild: '뿌리', alt: null, slots: [SLOT] }, { id: 'new2', nick: '다른시간', cls: '리퍼', role: 'D', cp: 5000, guild: '뿌리', alt: null, slots: ['2027-01-03/20'] }]);
const rec = L.reconcile(auto.layout, more, SLOT);
eq([rec.parties[0].length, rec.wait.includes('new1'), rec.wait.includes('new2'), rec.conv.length], [3, true, false, 1], '삭제된 신청은 빠지고 늦은 신청은 대기로');

// 인원이 적거나 서포터가 모자란 경우
const small = signups.filter((s) => s.guild === '뿌리' && s.role === 'D').slice(0, 9).map((s) => ({ ...s, alt: null, slots: [SLOT] }));
const sv = L.view(L.autoLayout(small, SLOT, '뿌리', true).layout, small);
eq([sv.parties.map((p) => p.members.length), sv.noSup], [[4, 4, 1], 3], '서포터가 없으면 4명씩 채우고 경고');
eq(L.view(L.autoLayout([], SLOT, '뿌리', true).layout, []).parties.length, 0, '신청이 없어도 문제 없음');
// 뿌리가 40명을 넘는 경우: 서포터 10명까지 먼저, 나머지는 전투력순
const big = [];
for (let i = 0; i < 50; i++) big.push({ id: 'b' + i, nick: 'b' + i, cls: i < 12 ? '바드' : '버서커', role: i < 12 ? 'S' : 'D', cp: 1000 + i, guild: '뿌리', alt: null, slots: [SLOT] });
big.push({ id: 'g', nick: 'g', cls: '버서커', role: 'D', cp: 99999, guild: '거목', alt: null, slots: [SLOT] });
const bi = L.slotInfo(big, SLOT, '뿌리');
eq([bi.n, bi.sup, bi.wait.some((p) => p.id === 'g'), bi.chosen.some((p) => p.id === 'b12'), bi.chosen.some((p) => p.id === 'b0')], [40, 10, true, false, false], '뿌리가 넘치면 거목은 대기, 뿌리 안에서는 전투력순');

console.log(`통과 ${pass} / 실패 ${fail}`);
process.exit(fail ? 1 : 0);
