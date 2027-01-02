// 파티 편성 규칙. 사이트 화면과 검증이 이 파일 하나를 같이 쓴다.
(function (root) {
  // 직업별 시너지 (패치로 바뀌면 여기만 고친다)
  var SYNERGY = {
    '디스트로이어': ['방깎'], '워로드': ['방깎', '백헤드'], '블래스터': ['방깎'], '서머너': ['방깎'], '리퍼': ['방깎'], '환수사': ['방깎'], '차원술사': ['방깎'],
    '배틀마스터': ['치적'], '스트라이커': ['치적'], '데빌헌터': ['치적'], '건슬링어': ['치적'], '아르카나': ['치적'], '기상술사': ['치적'],
    '창술사': ['치피증'], '호크아이': ['치피증'], '트레이서': ['치피증'],
    '버서커': ['피증'], '슬레이어': ['피증'], '인파이터': ['피증'], '브레이커': ['피증'], '소서리스': ['피증'], '데모닉': ['피증'], '소울이터': ['피증'], '가디언나이트': ['피증'],
    '기공사': ['공증'], '스카우터': ['공증'],
    '블레이드': ['백헤드']
  };
  var ORDER = ['방깎', '치적', '치피증', '피증', '공증', '백헤드'];
  var SEATS = 40;
  var TOLERANCE = 0.08; // 시너지 보정 때 맞바꿀 수 있는 전투력 차이

  function byCp(a, b) { return b.cp - a.cp; }

  // 자리 채우기: 서포터를 필요한 수까지 먼저 태우고, 남는 자리는 전투력순
  function pick(list, seats, supNeed) {
    var sup = list.filter(function (p) { return p.role === 'S'; }).sort(byCp).slice(0, Math.max(0, Math.min(supNeed, seats)));
    var rest = list.filter(function (p) { return sup.indexOf(p) < 0; }).sort(byCp).slice(0, Math.max(0, seats - sup.length));
    return sup.concat(rest);
  }

  // 편성 대상: 메인 길드 먼저 40명까지, 자리가 남을 때만 나머지 길드
  function pool(av, mainGuild) {
    var main = pick(av.filter(function (p) { return p.guild === mainGuild; }), SEATS, SEATS / 4);
    var supIn = main.filter(function (p) { return p.role === 'S'; }).length;
    var sub = pick(av.filter(function (p) { return p.guild !== mainGuild; }), SEATS - main.length, SEATS / 4 - supIn);
    var chosen = main.concat(sub);
    return { chosen: chosen, wait: av.filter(function (p) { return chosen.indexOf(p) < 0; }) };
  }

  function needSup(n) { return Math.floor(n / 4) + (n % 4 === 3 ? 1 : 0); }

  // 그 시간에 올 수 있는 사람들로 본 현황 (시간 확정 화면용)
  function slotInfo(signups, slot, mainGuild) {
    var av = signups.filter(function (p) { return (p.slots || []).indexOf(slot) >= 0; });
    var pl = pool(av, mainGuild);
    var n = pl.chosen.length;
    var sup = pl.chosen.filter(function (p) { return p.role === 'S'; }).length;
    var alt = pl.chosen.filter(function (p) { return p.role === 'D' && p.alt; }).length;
    var need = needSup(n);
    var mainN = av.filter(function (p) { return p.guild === mainGuild; }).length;
    return {
      slot: slot, av: av, chosen: pl.chosen, wait: pl.wait, n: n, mainN: mainN, subN: av.length - mainN,
      sup: sup, alt: alt, needSup: need, cover: need ? Math.min(sup + alt, need) / need : 1,
      cp: pl.chosen.reduce(function (s, p) { return s + p.cp; }, 0)
    };
  }

  // 추천 시간: 메인 길드 인원 → 편성 인원 → 서포터 충족 → 전투력 합
  function bestSlot(infos) {
    var best = null;
    infos.forEach(function (s) {
      if (!best) { best = s; return; }
      var a = [Math.min(s.mainN, SEATS), s.n, s.cover, s.cp];
      var b = [Math.min(best.mainN, SEATS), best.n, best.cover, best.cp];
      for (var k = 0; k < 4; k++) {
        if (a[k] !== b[k]) { if (a[k] > b[k]) best = s; break; }
      }
    });
    return best && best.n > 0 ? best : null;
  }

  // 시너지: 직업 설정(builds)에 그 직업 줄이 있으면 직각에 맞는 줄(직각을 모르면 첫 줄)의 값, 없으면 위 기본표
  var BUILDS = null;
  function setBuilds(b) { BUILDS = b || null; }
  function synOf(m) {
    if (BUILDS) {
      var rows = BUILDS.filter(function (b) { return b.cls === m.cls; });
      if (rows.length) return (build(m, BUILDS) || rows[0]).syn || [];
    }
    return SYNERGY[m.cls] || [];
  }

  // 파티 안 딜러들의 직업·시너지 겹침 (방깎은 겹쳐도 손해가 없어 제외). 같은 직업끼리는 시너지를 한 번만 센다
  function check(deal) {
    var cls = {};
    var by = {};
    deal.forEach(function (m) {
      cls[m.cls] = (cls[m.cls] || 0) + 1;
      by[m.cls] = by[m.cls] || {};
      (m.syn || synOf(m)).forEach(function (s) { by[m.cls][s] = 1; });
    });
    var syn = {};
    var dup = false;
    var score = 0;
    Object.keys(cls).forEach(function (c) {
      if (cls[c] > 1) { dup = true; score += 3 * (cls[c] - 1); }
      Object.keys(by[c]).forEach(function (s) { syn[s] = (syn[s] || 0) + 1; });
    });
    var over = [];
    Object.keys(syn).forEach(function (s) {
      if (s !== '방깎' && syn[s] > 1) { over.push(s); score += syn[s] - 1; }
    });
    return { syn: syn, dup: dup, over: over, score: score };
  }

  // 자동 편성 → { layout: {parties:[[id]], wait:[id], conv:[id], syn}, moved }
  function autoLayout(signups, slot, mainGuild, useSyn) {
    var info = slotInfo(signups, slot, mainGuild);
    var n = info.n;
    var count = Math.ceil(n / 4);
    var sup = info.chosen.filter(function (p) { return p.role === 'S'; }).map(function (p) { return { id: p.id, cls: p.cls, role: 'S', cp: p.cp }; });
    var deal = info.chosen.filter(function (p) { return p.role === 'D'; }).map(function (p) { return { id: p.id, cls: p.cls, role: 'D', cp: p.cp, alt: p.alt }; });

    // 1) 서포터가 모자라면 대체 가능한 딜러를 딜러 전투력이 낮은 사람부터 서포터 캐릭터로 전환
    var conv = [];
    var lack = info.needSup - sup.length;
    if (lack > 0) {
      var cands = deal.filter(function (m) { return m.alt; }).sort(function (a, b) { return a.cp - b.cp; }).slice(0, lack);
      cands.forEach(function (m) {
        conv.push(m.id);
        sup.push({ id: m.id, cls: m.alt.cls, role: 'S', cp: m.alt.cp });
      });
      deal = deal.filter(function (m) { return cands.indexOf(m) < 0; });
    }

    // 2) 전투력순 몰아주기: 서포터 1등 + 딜러 1~3등이 1파티, 그다음이 2파티…
    sup.sort(byCp);
    deal.sort(byCp);
    var parties = [];
    for (var i = 0; i < count; i++) parties.push({ sup: sup[i] || null, deal: [] });
    var rest = deal.concat(sup.slice(count));
    var k = 0;
    parties.forEach(function (pt, pi) {
      var seats = pt.sup ? 3 : 4;
      while (pt.deal.length < seats && k < rest.length) { rest[k].home = pi; pt.deal.push(rest[k++]); }
    });

    // 3) 시너지 보정: 옆 파티의 전투력 8% 이내 딜러끼리만 바꿔 직업 중복·시너지 겹침을 줄임 (전투력 낮은 쪽부터 내려보냄)
    var moved = 0;
    if (useSyn) {
      var improved = true;
      var guard = 0;
      while (improved && guard++ < 30) {
        improved = false;
        for (var p = 0; p < count - 1; p++) {
          var A = parties[p].deal;
          var B = parties[p + 1].deal;
          for (var x = A.length - 1; x >= 0; x--) {
            for (var y = 0; y < B.length; y++) {
              var a = A[x];
              var b = B[y];
              if (a.role !== 'D' || b.role !== 'D') continue;
              if (Math.abs(a.cp - b.cp) > TOLERANCE * Math.max(a.cp, b.cp)) continue;
              if (Math.abs(b.home - p) > 1 || Math.abs(a.home - (p + 1)) > 1) continue;
              var before = check(A).score + check(B).score;
              A[x] = b;
              B[y] = a;
              if (check(A).score + check(B).score < before) { improved = true; moved++; } else { A[x] = a; B[y] = b; }
            }
          }
        }
      }
    }
    return {
      layout: {
        parties: parties.map(function (pt) { return (pt.sup ? [pt.sup.id] : []).concat(pt.deal.map(function (m) { return m.id; })); }),
        wait: info.wait.slice().sort(byCp).map(function (p) { return p.id; }),
        conv: conv,
        syn: !!useSyn
      },
      moved: moved
    };
  }

  // 저장된 배치를 지금 신청 목록에 맞춤: 사라진 신청은 빼고, 배치에 없는 가능 인원은 대기로
  function reconcile(layout, signups, slot) {
    var ids = {};
    signups.forEach(function (s) { ids[s.id] = s; });
    var seen = {};
    var keep = function (id) { if (!ids[id] || seen[id]) return false; seen[id] = true; return true; };
    var parties = layout.parties.map(function (p) { return p.filter(keep); });
    var wait = layout.wait.filter(keep);
    signups.forEach(function (s) {
      if (!seen[s.id] && (s.slots || []).indexOf(slot) >= 0) { wait.push(s.id); seen[s.id] = true; }
    });
    return { parties: parties, wait: wait, conv: (layout.conv || []).filter(function (id) { return ids[id] && ids[id].alt; }), syn: layout.syn !== false };
  }

  // 신청자의 직각 찾기: 직업 설정(builds)에서 같은 직업 줄 가운데, 조회해 둔 직각 이름과 같은 줄
  function norm(t) { return String(t || '').replace(/[\s:·.,]/g, ''); }
  function build(s, builds) {
    if (!s || !s.ark || !builds) return null;
    var rows = builds.filter(function (b) { return b.cls === s.cls && b.name; });
    var hit = function (name) { var n = norm(name); return n ? rows.filter(function (b) { return norm(b.name) === n; })[0] : null; };
    var found = hit(s.ark.title);
    (s.ark.nodes || []).forEach(function (n) { if (!found) found = hit(n); });
    return found || null;
  }

  // 화면에 그릴 내용 계산
  function view(layout, signups, builds) {
    var by = {};
    signups.forEach(function (s) { by[s.id] = s; });
    var member = function (id) {
      var s = by[id];
      if (!s) return null;
      if (layout.conv.indexOf(id) >= 0 && s.alt) return { id: id, nick: s.alt.nick, cls: s.alt.cls, role: 'S', cp: s.alt.cp, guild: s.guild, main: s.nick };
      var b = s.role === 'D' ? build(s, builds) : null;
      return { id: id, nick: s.nick, cls: s.cls, role: s.role, cp: s.cp, guild: s.guild, main: null, type: b ? b.type : '', eng: b ? b.short || b.name : '', syn: s.role === 'D' ? synOf(s) : [] };
    };
    var order = function (a, b) { return a.role === b.role ? b.cp - a.cp : a.role === 'S' ? -1 : 1; };
    var noSup = 0;
    var parties = layout.parties.map(function (ids, i) {
      var mem = ids.map(member).filter(Boolean).sort(order);
      var deal = mem.filter(function (m) { return m.role === 'D'; });
      var c = check(deal);
      var warn = [];
      if (mem.length && !mem.some(function (m) { return m.role === 'S'; })) { warn.push('서폿 없음'); noSup++; }
      if (c.dup) warn.push('직업 중복');
      var sum = deal.reduce(function (t, m) { return t + m.cp; }, 0);
      var total = mem.reduce(function (t, m) { return t + m.cp; }, 0);
      return { index: i, title: (i + 1) + '파티', members: mem, avg: deal.length ? Math.round(sum / deal.length) : 0, avgAll: mem.length ? Math.round(total / mem.length) : 0, count: c.syn, over: c.over, syn: ORDER.filter(function (s) { return c.syn[s]; }).concat(Object.keys(c.syn).filter(function (s) { return ORDER.indexOf(s) < 0; })), warn: warn };
    });
    var wait = layout.wait.map(member).filter(Boolean).sort(byCp);
    var all = [];
    parties.forEach(function (p) { all = all.concat(p.members); });
    return {
      parties: parties, wait: wait, noSup: noSup,
      stats: { total: all.length, parties: parties.filter(function (p) { return p.members.length; }).length, sup: all.filter(function (m) { return m.role === 'S'; }).length, conv: all.filter(function (m) { return m.main; }).length }
    };
  }

  // 배치 바꾸기 (끌어다 놓기·눌러서 교체). 바뀐 새 배치를 돌려주고, 못 바꾸면 null
  function find(L, id) {
    for (var i = 0; i < L.parties.length; i++) {
      var mi = L.parties[i].indexOf(id);
      if (mi >= 0) return { pi: i, mi: mi };
    }
    var wi = L.wait.indexOf(id);
    return wi >= 0 ? { pi: -1, mi: wi } : null;
  }
  function clone(L) { return { parties: L.parties.map(function (p) { return p.slice(); }), wait: L.wait.slice(), conv: L.conv.slice(), syn: L.syn }; }
  function swap(layout, a, b) {
    var L = clone(layout);
    var pa = find(L, a);
    var pb = find(L, b);
    if (!pa || !pb || a === b) return null;
    if (pa.pi < 0) L.wait[pa.mi] = b; else L.parties[pa.pi][pa.mi] = b;
    if (pb.pi < 0) L.wait[pb.mi] = a; else L.parties[pb.pi][pb.mi] = a;
    return L;
  }
  function toParty(layout, a, pi) {
    var L = clone(layout);
    var pa = find(L, a);
    if (!pa || pa.pi === pi || !L.parties[pi] || L.parties[pi].length >= 4) return null;
    if (pa.pi < 0) L.wait.splice(pa.mi, 1); else L.parties[pa.pi].splice(pa.mi, 1);
    L.parties[pi].push(a);
    return L;
  }
  function toWait(layout, a) {
    var L = clone(layout);
    var pa = find(L, a);
    if (!pa || pa.pi < 0) return null;
    L.parties[pa.pi].splice(pa.mi, 1);
    L.wait.push(a);
    return L;
  }

  var api = { setBuilds: setBuilds, synOf: synOf, build: build, norm: norm, SYNERGY: SYNERGY, ORDER: ORDER, pick: pick, pool: pool, slotInfo: slotInfo, bestSlot: bestSlot, check: check, autoLayout: autoLayout, reconcile: reconcile, view: view, swap: swap, toParty: toParty, toWait: toWait };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WBLogic = api;
})(typeof window !== 'undefined' ? window : globalThis);
