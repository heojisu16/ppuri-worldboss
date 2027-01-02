// 뿌리·거목 월드 보스 사이트 화면
(function () {
  'use strict';

  var API = window.WB_API || 'https://snzjohkvyvudaqxjkqlk.supabase.co/functions/v1/wb';
  var L = window.WBLogic;
  var app = document.getElementById('app');
  var toastEl = document.getElementById('toast');
  var DOW = ['일', '월', '화', '수', '목', '금', '토'];
  // 화면 밝기: 오른쪽 위 단추로 밝게·어둡게를 고르고 이 기기에 기억해 둔다
  (function () {
    var btn = document.getElementById('theme');
    if (!btn) return;
    var root = document.documentElement;
    var paint = function () { btn.textContent = root.getAttribute('data-theme') === 'dark' ? '밝게' : '어둡게'; };
    btn.addEventListener('click', function () {
      var dark = root.getAttribute('data-theme') !== 'dark';
      if (dark) root.setAttribute('data-theme', 'dark'); else root.removeAttribute('data-theme');
      try { localStorage.setItem('wb-theme', dark ? 'dark' : 'light'); } catch (e) { /* 기억 못 해도 화면은 바뀜 */ }
      paint();
    });
    paint();
  })();
  var HOUR = 3600000;

  // 브라우저 저장 (막혀 있어도 동작은 하게)
  var store = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) { /* 저장 불가 */ } },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) { /* 저장 불가 */ } }
  };

  var S = {
    token: store.get('wb_token') || '',
    data: null,          // 서버에서 받은 이번 주 현황
    loading: false,
    gateErr: '',
    su: null,            // 신청 화면 입력 상태
    sel: null,           // 시간 확정 화면에서 고른 시간
    deadlineOpen: false,
    pick: null,          // 편성 화면에서 누른 사람
    dragId: null,
    saveNote: '',
    copyText: '',
    power: null,         // 전투력 다시 조회 결과
    pwTarget: 'admin',
    pwErr: ''
  };

  // ---------- 도우미 ----------
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(n) { return Math.round(n || 0).toLocaleString('ko-KR'); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function kst(iso) { return new Date(Date.parse(iso) + 9 * HOUR); }
  function fmtKst(iso) {
    var t = kst(iso);
    return DOW[t.getUTCDay()] + ' ' + (t.getUTCMonth() + 1) + '/' + t.getUTCDate() + ' ' + pad(t.getUTCHours()) + ':' + pad(t.getUTCMinutes());
  }
  function inputKst(iso) {
    var t = kst(iso);
    return t.getUTCFullYear() + '-' + pad(t.getUTCMonth() + 1) + '-' + pad(t.getUTCDate()) + 'T' + pad(t.getUTCHours()) + ':' + pad(t.getUTCMinutes());
  }
  function dayOf(date) {
    var days = S.data.week.days;
    for (var i = 0; i < days.length; i++) if (days[i].date === date) return days[i];
    return null;
  }
  function slotLabel(key) {
    var p = key.split('/');
    var d = dayOf(p[0]);
    return (d ? d.dow + ' ' + d.md : p[0]) + ' ' + p[1] + '시';
  }
  function confirmedSlot() {
    var c = S.data && S.data.week.confirmed;
    return c ? c.date + '/' + c.hour : null;
  }
  // 임시 편성: 시간을 확정하지 않고 관리자 화면에서만 짜 보는 편성 (저장하지 않음)
  function slotNow() { return S.trial ? S.trial.slot : confirmedSlot(); }
  function layNow() { return S.trial ? S.trial.layout : S.data && S.data.layout; }
  // 시간 목록을 글로: 이어진 3개 이상은 14~23시, 아니면 20·21시
  function hoursText(hs) {
    if (!hs || !hs.length) return '닫힘';
    var run = hs.every(function (h, i) { return !i || h === hs[i - 1] + 1; });
    return (run && hs.length >= 3 ? hs[0] + '~' + hs[hs.length - 1] : hs.join('·')) + '시';
  }
  function dayHours(day) {
    if (day.hours) return day.hours;
    var out = [];
    for (var h = day.from; h <= day.to; h++) out.push(h);
    return out;
  }
  function isAdmin() { return !!S.data && S.data.role === 'admin'; }
  function canon(l) { return l ? JSON.stringify([l.parties, l.wait, l.conv || [], l.syn !== false]) : ''; }
  function mySignup() {
    var key = store.get('wb_me');
    if (!key || !S.data) return null;
    return S.data.signups.filter(function (s) { return s.rosterKey === key; })[0] || null;
  }

  var toastTimer = null;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.hidden = true; }, 2800);
  }

  // ---------- 서버 호출 ----------
  function api(action, body) {
    var payload = { action: action, token: S.token };
    Object.keys(body || {}).forEach(function (k) { payload[k] = body[k]; });
    // 본문을 일반 글자로 보내 브라우저의 사전 확인 요청을 줄인다 (서버는 JSON으로 읽음)
    return fetch(API, { method: 'POST', headers: { 'content-type': 'text/plain;charset=UTF-8' }, body: JSON.stringify(payload) }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (r.ok) return j;
        var e = new Error(j.error || '요청을 처리하지 못했습니다 (' + r.status + ')');
        e.status = r.status;
        if (r.status === 401 && action !== 'login') leave('다시 입장해 주세요');
        throw e;
      });
    }, function () { throw new Error('서버에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요'); });
  }
  function leave(msg) {
    S.token = '';
    S.data = null;
    S.su = null;
    store.del('wb_token');
    S.gateErr = msg || '';
    render();
  }
  function refresh() {
    return api('state').then(function (d) {
      S.data = d;
      L.setBuilds(d.builds);
      return d;
    });
  }
  // 버튼을 눌러 서버에 반영하고 화면을 다시 그리는 공통 흐름
  function run(promise, okMsg) {
    app.classList.add('busy');
    return promise.then(function (v) {
      app.classList.remove('busy');
      if (okMsg) toast(okMsg);
      return v;
    }, function (e) {
      app.classList.remove('busy');
      toast(e.message);
      throw e;
    });
  }

  // ---------- 화면: 입장 ----------
  function viewGate(adminOnly) {
    return '<main class="phone">' +
      '<div class="head"><div><p class="eyebrow">로스트아크 길드</p><h1>뿌리 · 거목 월드 보스</h1></div></div>' +
      '<form class="card stack" data-form="login">' +
      '<label class="label" for="pw">' + (adminOnly ? '관리자 비밀번호' : '비밀번호') + '</label>' +
      '<input id="pw" class="input' + (S.gateErr ? ' bad' : '') + '" type="password" autocomplete="current-password" maxlength="64" required>' +
      (S.gateErr ? '<p class="err">' + esc(S.gateErr) + '</p>' : '') +
      '<button class="btn primary big">입장</button>' +
      '</form>' +
      (adminOnly ? '' : '<p class="note">길드 공지에 있는 비밀번호를 입력해 주세요. <a href="guide.html">사용법 보기</a></p>') +
      '</main>';
  }

  // ---------- 화면: 홈 ----------
  function statusLine() {
    var w = S.data.week;
    if (w.confirmed) return slotLabel(confirmedSlot()) + ' 확정' + (w.published ? ' · 편성표 공개' : ' · 편성 중');
    if (w.closed) return '신청 마감 · 시간 확정 전';
    return '신청 받는 중 · 마감 ' + fmtKst(w.deadline);
  }
  function countLine() {
    var g = S.data.guilds;
    var main = S.data.signups.filter(function (s) { return s.guild === g.main; }).length;
    return '신청 ' + S.data.signups.length + '명 · ' + g.main + ' ' + main + ' · ' + g.sub + ' ' + (S.data.signups.length - main);
  }
  function viewHome() {
    var d = S.data;
    var w = d.week;
    var mine = mySignup();
    var menu = '';
    var canSign = !w.closed || isAdmin();
    menu += '<a class="btn primary big" href="#/signup">' + (isAdmin() && w.closed ? '신청 추가·수정' : mine ? '신청 수정' : '참가 신청') + '</a>';
    if (isAdmin()) {
      menu += '<a class="btn big" href="#/slots">시간 확정</a>';
      menu += '<a class="btn big" href="#/parties">파티 편성</a>';
      menu += '<a class="btn big quiet" href="#/password">비밀번호 변경</a>';
    } else {
      menu += '<a class="btn big" href="#/parties">편성표 보기</a>';
    }
    return '<main class="phone">' +
      '<div class="head"><div><p class="eyebrow">' + esc(d.guilds.main) + ' · ' + esc(d.guilds.sub) + ' 월드 보스' + (isAdmin() ? ' · 관리자' : '') + '</p><h1>' + esc(w.label) + '</h1></div>' + fbButton() + '</div>' +
      '<div class="card stack">' +
      '<b>' + esc(statusLine()) + '</b>' +
      '<p class="note">' + esc(countLine()) + '</p>' +
      (mine ? '<p class="note">내 신청: ' + esc(mine.nick) + ' (' + esc(mine.cls) + ')</p>' : '') +
      (!canSign && !mine ? '<p class="note">이번 주 신청은 마감되었습니다.</p>' : '') +
      '</div>' +
      '<div class="menu">' + menu + '</div>' +
      (!isAdmin() && !w.published ? '<p class="note">편성표는 관리자가 공개하면 볼 수 있습니다.</p>' : '') +
      '<div class="row" style="gap:20px"><a class="link" style="display:inline-flex;align-items:center" href="guide.html">사용법</a><button class="link" data-act="logout">나가기</button></div>' +
      '</main>';
  }

  // ---------- 화면: 신청 ----------
  function newSignup() {
    return { name: store.get('wb_name') || '', roster: null, pick: null, role: 'D', alt: null, slots: {}, day: 0, done: null, err: '', loading: false };
  }
  function suChar(nick) {
    var su = S.su;
    if (!su || !su.roster) return null;
    return su.roster.chars.filter(function (c) { return c.nick === nick; })[0] || null;
  }
  function suAlts() {
    var su = S.su;
    if (!su.roster || !su.pick) return [];
    return su.roster.chars.filter(function (c) { return c.sup && c.nick !== su.pick; }).sort(function (a, b) { return b.cp - a.cp; });
  }
  function suSlots() { return Object.keys(S.su.slots).filter(function (k) { return S.su.slots[k]; }).sort(); }
  function lookup(name, all) {
    var su = S.su;
    su.loading = true;
    su.err = '';
    render();
    return api('lookup', { name: name, all: !!all }).then(function (r) {
      su.loading = false;
      su.roster = r;
      su.name = name;
      store.set('wb_name', name);
      var g = S.data.guilds;
      var ok = function (c) { return c.guild === g.main || c.guild === g.sub; };
      if (r.mine) {
        // 이미 신청한 내역이 있으면 그대로 채움 (목록 뒤쪽 캐릭터면 전체를 다시 불러옴)
        if (!r.chars.some(function (c) { return c.nick === r.mine.nick; }) && r.more > 0 && !all) return lookup(name, true);
        if (!isAdmin()) store.set('wb_me', r.rosterKey);
        su.pick = r.mine.nick;
        su.role = r.mine.role;
        su.alt = r.mine.alt ? r.mine.alt.nick : null;
        su.slots = {};
        r.mine.slots.forEach(function (k) { su.slots[k] = true; });
      } else if (!su.pick || !suChar(su.pick)) {
        var first = r.chars.filter(ok)[0];
        su.pick = first ? first.nick : null;
        su.role = first && first.sup ? 'S' : 'D';
        su.alt = null;
      }
      render();
    }, function (e) {
      su.loading = false;
      su.err = e.message;
      render();
    });
  }
  function viewSignup() {
    var d = S.data;
    var w = d.week;
    var su = S.su;
    var g = d.guilds;
    var head = '<div class="head"><div><p class="eyebrow"><a href="#/">← ' + esc(w.label) + '</a></p><h1>참가 신청</h1>' +
      '<p class="note">' + (w.closed ? '신청 마감' : '마감 ' + esc(fmtKst(w.deadline))) + '</p></div></div>';

    if (su.done) {
      var s = su.done;
      return '<main class="phone">' + head +
        '<div class="card"><dl class="summary">' +
        '<div><dt>캐릭터</dt><dd>' + esc(s.nick) + ' · ' + esc(s.cls) + '</dd></div>' +
        '<div><dt>역할</dt><dd>' + (s.role === 'S' ? '서포터' : '딜러') + ' · 전투력 ' + num(s.cp) + '</dd></div>' +
        (s.alt ? '<div><dt>서포터 대체</dt><dd>' + esc(s.alt.nick) + ' · ' + esc(s.alt.cls) + '</dd></div>' : '') +
        '<div><dt>길드</dt><dd>' + esc(s.guild) + '</dd></div>' +
        '<div><dt>가능 시간</dt><dd>' + s.slots.map(function (k) { return esc(slotLabel(k)); }).join(', ') + '</dd></div>' +
        '</dl></div>' +
        '<p class="note">신청되었습니다. 시간이 확정되면 편성표에서 파티를 확인할 수 있습니다.</p>' +
        '<div class="menu"><a class="btn dark big" href="#/">처음으로</a><button class="btn big" data-act="su-edit">신청 수정</button></div>' +
        '</main>';
    }
    if (w.closed && !isAdmin()) {
      var mine = mySignup();
      return '<main class="phone">' + head +
        '<div class="banner">이번 주 신청은 마감되었습니다. 바꿀 내용이 있으면 관리자에게 알려 주세요.</div>' +
        (mine ? '<div class="card"><dl class="summary"><div><dt>내 신청</dt><dd>' + esc(mine.nick) + ' · ' + esc(mine.cls) + '</dd></div></dl></div>' : '') +
        '<a class="btn big" href="#/">처음으로</a></main>';
    }

    var html = '<main class="phone">' + head;
    if (w.closed) html += '<div class="banner">마감된 뒤에는 관리자만 신청을 추가하거나 고칠 수 있습니다.</div>';

    // 1) 캐릭터 불러오기
    html += '<form class="stack" data-form="lookup">' +
      '<label class="label" for="name">캐릭터 이름</label>' +
      '<div class="row"><input id="name" class="input" value="' + esc(su.name) + '" maxlength="12" autocomplete="off" placeholder="원정대 캐릭터 아무거나" required>' +
      '<button class="btn dark"' + (su.loading ? ' disabled' : '') + '>' + (su.loading ? '불러오는 중' : '불러오기') + '</button></div>' +
      (su.err ? '<p class="err">' + esc(su.err) + '</p>' : '') +
      '</form>';

    if (su.roster) {
      var r = su.roster;
      // 2) 캐릭터 고르기
      html += '<div class="stack"><p class="label">참가 캐릭터</p>';
      if (!r.chars.length) html += '<div class="banner">아이템 레벨 1700 이상 캐릭터가 없습니다.</div>';
      r.chars.forEach(function (c) {
        var ok = c.guild === g.main || c.guild === g.sub;
        html += '<button type="button" class="char' + (su.pick === c.nick ? ' on' : '') + '" data-act="su-pick" data-v="' + esc(c.nick) + '"' + (ok ? '' : ' disabled') + ' aria-pressed="' + (su.pick === c.nick) + '">' +
          '<span class="dot"></span>' +
          '<span class="who"><b>' + esc(c.nick) + '</b><span>' + esc(c.cls) + ' · ' + num(c.ilvl) + ' · ' + esc(c.guild || '길드 없음') + (ok ? '' : ' (신청 불가)') + '</span></span>' +
          '<span class="cp"><b>' + num(c.cp) + '</b><span>전투력</span></span>' +
          '</button>';
      });
      if (r.more > 0) html += '<button type="button" class="link" data-act="su-more">캐릭터 ' + r.more + '개 더 보기</button>';
      var picked = suChar(su.pick);
      if (picked && picked.guild === g.sub) html += '<p class="note">' + esc(g.sub) + ' 길드는 ' + esc(g.main) + ' 자리가 남을 때 편성됩니다.</p>';
      html += '</div>';

      if (picked) {
        // 3) 역할
        if (picked.sup) {
          html += '<div class="stack"><p class="label">역할</p><div class="tabs">' +
            '<button type="button" class="chipbtn' + (su.role === 'S' ? ' on' : '') + '" data-act="su-role" data-v="S" aria-pressed="' + (su.role === 'S') + '">서포터</button>' +
            '<button type="button" class="chipbtn' + (su.role === 'D' ? ' on' : '') + '" data-act="su-role" data-v="D" aria-pressed="' + (su.role === 'D') + '">딜러</button>' +
            '</div></div>';
        }
        var alts = su.role === 'D' ? suAlts() : [];
        if (alts.length) {
          var alt = suChar(su.alt) || alts[0];
          html += '<div class="stack"><label class="check"><input type="checkbox" data-change="su-alt"' + (su.alt ? ' checked' : '') + '>' +
            '<span>서포터가 모자라면 <b>' + esc(alt.nick) + '</b>(' + esc(alt.cls) + ' · ' + num(alt.cp) + ')로 갈 수 있어요</span></label>';
          if (su.alt && alts.length > 1) {
            html += '<div class="names">';
            alts.forEach(function (a) {
              html += '<button type="button" class="btn small' + (su.alt === a.nick ? ' dark' : '') + '" data-act="su-altpick" data-v="' + esc(a.nick) + '">' + esc(a.nick) + '</button>';
            });
            html += '</div>';
          }
          html += '</div>';
        }

        // 4) 가능한 시간
        var day = w.days[su.day] || w.days[0];
        html += '<div class="stack"><div class="between"><p class="label">가능한 시간 (여러 개 선택)</p><span class="note">' + suSlots().length + '개 선택</span></div><div class="tabs">';
        w.days.forEach(function (x, i) {
          var cnt = suSlots().filter(function (k) { return k.indexOf(x.date + '/') === 0; }).length;
          html += '<button type="button" class="chipbtn' + (i === su.day ? ' on' : '') + (x.kind !== '평일' ? ' red' : '') + '" data-act="su-day" data-v="' + i + '" aria-pressed="' + (i === su.day) + '">' + esc(x.dow + ' ' + x.md) + (cnt ? '<span class="badge">' + cnt + '</span>' : '') + '</button>';
        });
        html += '</div><div class="between"><span class="note' + (day.kind !== '평일' ? ' red' : '') + '">' + esc(day.kind) + ' · ' + hoursText(dayHours(day)) + ' 출발</span>' +
          '<button type="button" class="link" style="min-height:28px" data-act="su-allday">이 날 전부</button></div><div class="hours">';
        dayHours(day).forEach(function (h) {
          var key = day.date + '/' + h;
          html += '<button type="button" class="chipbtn' + (su.slots[key] ? ' on' : '') + '" data-act="su-slot" data-v="' + esc(key) + '" aria-pressed="' + !!su.slots[key] + '">' + h + '시</button>';
        });
        html += '</div></div>';

        // 5) 신청
        html += '<div class="stack"><button type="button" class="btn primary big" data-act="su-submit"' + (suSlots().length ? '' : ' disabled') + '>' + (r.mine ? '신청 수정' : '신청하기') + '</button>' +
          (r.mine ? '<button type="button" class="link" data-act="su-cancel">신청 취소</button>' : '') + '</div>';
      }
      if (r.low > 0) html += '<p class="note">아이템 레벨 1700 미만 ' + r.low + '개는 목록에서 뺐습니다.</p>';
    } else if (!su.loading) {
      html += '<p class="note">이름을 넣고 불러오면 직업·전투력·길드가 자동으로 채워집니다.</p>';
    }
    return html + '</main>';
  }

  // ---------- 화면: 시간 확정 (관리자) ----------
  function slotInfos() {
    var d = S.data;
    var out = [];
    d.week.days.forEach(function (day) {
      dayHours(day).forEach(function (h) { out.push(L.slotInfo(d.signups, day.date + '/' + h, d.guilds.main)); });
    });
    return out;
  }
  function tier(n) { return n >= 30 ? 4 : n >= 20 ? 3 : n >= 10 ? 2 : n >= 1 ? 1 : 0; }
  function viewSlots() {
    var d = S.data;
    var w = d.week;
    var g = d.guilds;
    var infos = slotInfos();
    var by = {};
    infos.forEach(function (x) { by[x.slot] = x; });
    var best = L.bestSlot(infos);
    var fixed = confirmedSlot();
    if (!S.sel || !by[S.sel]) S.sel = fixed && by[fixed] ? fixed : best ? best.slot : infos[0].slot;
    var cur = by[S.sel];
    var mainN = d.signups.filter(function (s) { return s.guild === g.main; }).length;

    var html = '<main class="page">' +
      '<div class="head"><div><p class="eyebrow"><a href="#/">← ' + esc(w.label) + '</a></p><h1>시간 확정</h1></div>' +
      '<div class="meta"><span>신청 <strong>' + d.signups.length + '명</strong> (' + esc(g.main) + ' ' + mainN + ' · ' + esc(g.sub) + ' ' + (d.signups.length - mainN) + ')</span>' +
      '<span>마감 <strong>' + esc(fmtKst(w.deadline)) + '</strong></span>' +
      '<button class="btn small" data-act="deadline-open">마감 변경</button>' +
      fbButton() + '</div></div>';
    if (S.deadlineOpen) {
      html += '<form class="card tools" data-form="deadline"><label class="label" for="dl">신청 마감 (한국 시각)</label>' +
        '<input id="dl" class="input small" type="datetime-local" value="' + inputKst(w.deadline) + '" required>' +
        '<button class="btn small dark">저장</button><button type="button" class="btn small" data-act="deadline-open">닫기</button></form>';
    }

    // 시간대별 가능 인원: 열린 날·열린 시간만 보여 준다
    var hourSet = {};
    w.days.forEach(function (x) { dayHours(x).forEach(function (h) { hourSet[h] = 1; }); });
    var hoursAll = Object.keys(hourSet).map(Number).sort(function (x, y) { return x - y; });
    var nCol = hoursAll.length;
    var cols = 'style="grid-template-columns:repeat(' + nCol + ',minmax(0,1fr))"';
    var nextNote = '';
    if (w.schedOnce && w.schedDefault) {
      var nx = [['fri', '금'], ['sun', '일'], ['tue', '화']].filter(function (k) { return w.schedDefault[k[0]].length; })
        .map(function (k) { return k[1] + ' ' + hoursText(w.schedDefault[k[0]]); }).join(' · ');
      nextNote = '<span class="note">다음 주부터 ' + esc(nx) + '</span>';
    }
    html += '<section class="card stack"><div class="between"><h2>시간대별 가능 인원</h2>' +
      '<div class="legend"><span><i></i>추천</span><span>큰 숫자 ' + esc(g.main) + ' · 아래 ' + esc(g.sub) + '·서포터</span></div></div>' +
      '<div class="dayset">' + (w.allDays || w.days).map(function (day) {
        return '<div' + (day.off ? ' class="off"' : '') + '><b' + (day.kind !== '평일' && !day.off ? ' class="red"' : '') + '>' + esc(day.dow + ' ' + day.md) + '</b><span>' + esc(hoursText(day.off ? [] : dayHours(day))) + '</span></div>';
      }).join('') + nextNote + '<button class="btn small" data-act="sched-open">일정 설정</button></div>';
    html += '<div class="scroll-x" data-keep="heat"><div class="heat" style="min-width:' + (102 + nCol * 78) + 'px;max-width:' + (102 + nCol * 138) + 'px"><div class="heat-row"><div class="heat-day"></div><div class="heat-cells" ' + cols + '>';
    hoursAll.forEach(function (h) { html += '<div class="heat-h">' + h + '시</div>'; });
    html += '</div></div>';
    w.days.forEach(function (day) {
      html += '<div class="heat-row"><div class="heat-day' + (day.kind !== '평일' ? ' red' : '') + '"><b>' + esc(day.dow + ' ' + day.md) + '</b>' +
        (day.kind !== '평일' ? '<span class="note">' + esc(day.kind) + '</span>' : '') + '</div><div class="heat-cells" ' + cols + '>';
      hoursAll.forEach(function (hh) {
        var x = by[day.date + '/' + hh];
        if (!x) { html += '<div class="cell-off"></div>'; return; }
        var cls = 'cell t' + tier(x.mainN) + (x.slot === S.sel ? ' sel' : '') + (best && best.slot === x.slot ? ' best' : '') + (fixed === x.slot ? ' fixed' : '');
        html += '<button class="' + cls + '" data-act="slot-sel" data-v="' + x.slot + '" aria-pressed="' + (x.slot === S.sel) + '" aria-label="' + esc(slotLabel(x.slot)) + ' ' + esc(g.main) + ' ' + x.mainN + '명">' +
          '<b>' + x.mainN + '</b><span>' + esc(g.sub) + ' ' + x.subN + ' · 서폿 ' + x.av.filter(function (p) { return p.role === 'S'; }).length + '</span></button>';
      });
      html += '</div></div>';
    });
    html += '</div></div></section>';

    // 선택한 시간 상세
    var lack = cur.needSup - cur.sup;
    html += '<div class="split"><section class="side card">' +
      '<div><p class="eyebrow">선택한 시간' + (best && best.slot === cur.slot ? ' · 추천' : '') + '</p><p class="big-title">' + esc(slotLabel(cur.slot)) + '</p></div>' +
      '<div class="tiles">' +
      '<div><span>편성</span><b>' + cur.n + '명</b></div>' +
      '<div><span>대기</span><b>' + cur.wait.length + '명</b></div>' +
      '<div><span>서포터</span><b>' + cur.sup + ' / ' + cur.needSup + '</b></div>' +
      '<div><span>서포터 대체 가능</span><b>' + cur.alt + '명</b></div>' +
      '</div>';
    if (lack > 0) {
      html += '<div class="banner">서포터가 ' + lack + '명 모자랍니다.' + (cur.alt ? ' 대체 가능한 ' + Math.min(cur.alt, lack) + '명을 서포터 캐릭터로 돌립니다.' : '') +
        (lack > cur.alt ? ' 그래도 ' + (lack - cur.alt) + '개 파티는 서포터가 없습니다.' : '') + '</div>';
    }
    if (cur.wait.length) {
      html += '<div class="stack"><p class="label">대기</p><div class="names">' +
        cur.wait.slice().sort(function (a, b) { return b.cp - a.cp; }).map(function (p) { return '<span>' + esc(p.nick) + ' · ' + esc(p.guild) + '</span>'; }).join('') + '</div></div>';
    }
    if (fixed === cur.slot) {
      html += '<div class="stack"><a class="btn primary big" href="#/parties">파티 편성으로</a><button class="link" data-act="unconfirm">확정 취소</button></div>';
    } else {
      html += '<div class="stack"><button class="btn primary big" data-act="confirm"' + (cur.n ? '' : ' disabled') + '>' + (fixed ? '이 시간으로 변경' : '이 시간으로 확정') + '</button>' +
        '<p class="note">' + (fixed ? '지금 확정: ' + esc(slotLabel(fixed)) + '. 바꾸면 짜 둔 편성이 지워집니다.' : '확정하면 길드원 신청이 마감됩니다.') + '</p>' +
        '<button class="btn" data-act="trial"' + (cur.n ? '' : ' disabled') + '>확정 없이 임시 편성 해 보기</button></div>';
    }
    html += '</section>';

    // 신청자 목록
    var chosen = {};
    cur.chosen.forEach(function (p) { chosen[p.id] = 1; });
    var waiting = {};
    cur.wait.forEach(function (p) { waiting[p.id] = 1; });
    var rank = function (p) { return chosen[p.id] ? 0 : waiting[p.id] ? 1 : 2; };
    var rows = d.signups.slice().sort(function (a, b) { return rank(a) - rank(b) || b.cp - a.cp; });
    var mean = function (list) { return list.length ? Math.round(list.reduce(function (t, p) { return t + p.cp; }, 0) / list.length).toLocaleString('en-US') : '-'; };
    var avg = !cur.n ? '' : '<div class="avg"><span>편성 예상 ' + cur.n + '명 평균</span><b class="mono">' + mean(cur.chosen) + '</b>' +
      '<span>딜 <b class="mono">' + mean(cur.chosen.filter(function (p) { return p.role !== 'S'; })) + '</b></span>' +
      '<span>폿 <b class="mono">' + mean(cur.chosen.filter(function (p) { return p.role === 'S'; })) + '</b></span></div>';
    html += '<section class="main card"><div class="between"><div class="row" style="align-items:center;flex-wrap:wrap;gap:8px 16px"><h2>신청자 ' + d.signups.length + '명</h2>' + avg + '</div><div class="row"><button class="btn small" data-act="refresh-power-all"' + (d.signups.length ? '' : ' disabled') + '>전투력 다시 조회</button><a class="btn small" href="#/signup">대신 신청</a>' +
      '<button class="btn small" data-act="reset-week"' + (d.signups.length || fixed ? '' : ' disabled') + '>이번 주 전체 초기화</button></div></div>';
    if (!rows.length) html += '<p class="empty">아직 신청이 없습니다.</p>';
    else {
      html += '<div class="table-box" data-keep="table"><table class="t"><thead><tr><th>닉네임</th><th>길드</th><th>직업</th><th>역할</th><th class="num">전투력</th><th>서포터 대체</th><th>' + esc(slotLabel(cur.slot)) + '</th><th></th></tr></thead><tbody>';
      rows.forEach(function (p) {
        var st = chosen[p.id] ? '참석' : waiting[p.id] ? '<span class="waiting">대기</span>' : '<span class="note">미참석</span>';
        html += '<tr><th>' + esc(p.nick) + '</th><td>' + esc(p.guild) + '</td><td>' + esc(p.cls) + '</td><td>' + (p.role === 'S' ? '<span class="tag sup">서폿</span>' : '<span class="tag">딜러</span>') + '</td>' +
          '<td class="num">' + num(p.cp) + '</td><td>' + (p.alt ? esc(p.alt.nick) + ' · ' + esc(p.alt.cls) : '') + '</td><td>' + st + '</td>' +
          '<td><button class="x" data-act="remove" data-v="' + esc(p.id) + '" aria-label="' + esc(p.nick) + ' 신청 삭제">×</button></td></tr>';
      });
      html += '</tbody></table></div>';
    }
    return html + '</section></div></main>';
  }

  // ---------- 화면: 파티 편성·편성표 ----------
  function nickOf(id) {
    var s = S.data.signups.filter(function (x) { return x.id === id; })[0];
    return s ? s.nick : '';
  }
  function memberHtml(m, edit, meId) {
    var cls = 'm' + (m.role === 'S' ? ' sup' : '') + (m.id === meId ? ' me' : '') + (S.pick === m.id ? ' pick' : '');
    var syn = m.syn || [];
    var sub = esc(m.cls) + (m.eng ? ' · ' + esc(m.eng) : '') + (syn.length ? ' · ' + esc(syn.join('·')) : '') + (m.guild !== S.data.guilds.main ? ' · ' + esc(m.guild) : '') + (m.main ? ' · 본캐 ' + esc(m.main) : '');
    return '<div class="' + cls + '" data-id="' + esc(m.id) + '"' + (edit ? ' draggable="true" role="button" tabindex="0" aria-pressed="' + (S.pick === m.id) + '"' : '') + '>' +
      '<span class="tag' + (m.role === 'S' ? ' sup' : m.type === '사멸' ? ' ta' : m.type === '타대' ? ' tb' : '') + '">' + (m.role === 'S' ? '서폿' : esc(m.type || '딜러')) + '</span>' +
      '<span class="who"><b>' + esc(m.nick) + '</b><span>' + sub + '</span></span>' +
      '<span class="mono">' + num(m.cp) + '</span></div>';
  }
  // 대기 명단: 서포터·딜러를 나눠 전투력순으로
  function waitLines(v) {
    return [['S', '대기 서포터'], ['D', '대기 딜러']].map(function (g) {
      var list = v.wait.filter(function (m) { return m.role === g[0]; });
      return list.length ? g[1] + ': ' + list.map(function (m) { return m.nick + '(' + num(m.cp) + ')'; }).join(' · ') : '';
    }).filter(Boolean);
  }
  function siteUrl() { return location.origin + location.pathname; }
  function copyTextOf(v) {
    var d = S.data;
    var w = d.week;
    var lines = [d.guilds.main + ' 월드 보스 · ' + slotLabel(slotNow())];
    if (w.gather) lines.push(w.gather);
    lines.push('');
    v.parties.forEach(function (p) {
      if (!p.members.length) return;
      lines.push(p.title + ' | ' + p.members.map(function (m) { return m.nick + '(' + m.cls + (m.main ? ', 본캐 ' + m.main : '') + ')'; }).join(' · '));
    });
    waitLines(v).forEach(function (t) { lines.push(t); });
    return lines.join('\n');
  }
  function viewParties() {
    var d = S.data;
    var w = d.week;
    var admin = isAdmin();
    var trial = admin && S.trial;
    var slot = slotNow();
    var lay = layNow();
    var head = function (meta, title) {
      return '<div class="head"><div><p class="eyebrow"><a href="#/">← ' + esc(w.label) + '</a></p><h1>' + (title || (admin ? '파티 편성' : '편성표')) + '</h1></div>' + (meta || '') + '</div>';
    };
    if (!slot) {
      return '<main class="page">' + head() + '<div class="card empty">' +
        (admin ? '시간을 먼저 확정해 주세요.<br><br><a class="btn dark" href="#/slots">시간 확정으로</a>' : '아직 시간이 확정되지 않았습니다.') + '</div></main>';
    }
    if (!lay) {
      return '<main class="page">' + head('<div class="meta"><span>확정 <strong>' + esc(slotLabel(slot)) + '</strong></span></div>') +
        '<div class="card empty">' + (admin ? '편성을 준비하고 있습니다.' : '편성표가 아직 공개되지 않았습니다. 관리자가 공개하면 여기에서 볼 수 있습니다.') + '</div></main>';
    }
    var v = L.view(lay, d.signups, d.builds);
    var mine = mySignup();
    var meId = mine ? mine.id : null;
    var st = v.stats;
    var meta = '<div class="meta"><span><strong>' + esc(slotLabel(slot)) + '</strong></span><span>편성 <strong>' + st.total + '명</strong></span><span>파티 <strong>' + st.parties + '개</strong></span>' +
      '<span>서포터 <strong>' + st.sup + '명</strong>' + (st.conv ? ' (대체 ' + st.conv + ')' : '') + '</span>' +
      (v.noSup ? '<span class="alert">서포터 없는 파티 ' + v.noSup + '개</span>' : '') + '</div>';
    var html = '<main class="page">' + head(meta);
    // 편성된 인원 전체 평균 전투력 (대체 서포터는 서포터 캐릭터 전투력으로)
    var seated = [];
    v.parties.forEach(function (p) { p.members.forEach(function (m) { seated.push(m); }); });
    var mean = function (list) { return list.length ? num(Math.round(list.reduce(function (t, m) { return t + m.cp; }, 0) / list.length)) : '-'; };
    var avgBox = !seated.length ? '' : ('<div class="avg" style="align-self:flex-start"><span>편성 ' + seated.length + '명 평균</span><b class="mono">' + mean(seated) + '</b>' +
        '<span>딜 <b class="mono">' + mean(seated.filter(function (m) { return m.role !== 'S'; })) + '</b></span>' +
        '<span>폿 <b class="mono">' + mean(seated.filter(function (m) { return m.role === 'S'; })) + '</b></span></div>');

    if (admin) {
      if (trial) {
        html += '<div class="banner between"><span><b>임시 편성</b> · ' + esc(slotLabel(slot)) + ' 기준입니다. 저장되지 않고 길드원에게 보이지 않습니다.</span>' +
          '<span class="row"><button class="btn small dark" data-act="trial-confirm">이 편성 그대로 시간 확정</button><a class="btn small" href="#/slots">돌아가기</a></span></div>';
      }
      html += '<div class="card stack"><div class="tools">' +
        '<label class="switch"><input type="checkbox" data-change="syn"' + (lay.syn !== false ? ' checked' : '') + '><i></i>시너지 보정 <b>' + (lay.syn !== false ? '켜짐' : '꺼짐') + '</b></label>' +
        '<button class="btn small" data-act="recompose">다시 편성</button>' +
        '<button class="btn small" data-act="add-party"' + (lay.parties.length >= 10 ? ' disabled' : '') + '>파티 추가</button>' +
        '<button class="btn small" data-act="refresh-power">전투력 다시 조회</button>' +
        '<button class="btn small" data-act="builds-open">직업 설정</button>' +
        '<button class="btn small" data-act="copy">편성표 복사</button>' +
        (trial ? '</div>' :
        '<button class="btn small' + (w.published ? ' dark' : ' pub') + '" data-act="publish">' + (w.published ? '공개 중 · 내리기' : '길드원에게 공개') + '</button>' +
        '<span class="saved" id="saved">' + esc(S.saveNote) + '</span></div>' +
        '<div class="tools"><label for="gather">메모</label><input id="gather" class="input small" style="flex:1;min-width:180px" maxlength="40" value="' + esc(w.gather || '') + '" placeholder="예: 20:50까지 길드 채팅 집결" data-change="meta"></div>') +
        '<p class="note">끌어다 놓거나 두 명을 차례로 누르면 자리가 바뀝니다. 한 명을 누른 뒤 파티의 빈 곳이나 대기 칸을 눌러 옮길 수도 있습니다.</p>';
      if (S.pick) {
        var ps = d.signups.filter(function (x) { return x.id === S.pick; })[0];
        if (ps) {
          var isConv = lay.conv.indexOf(ps.id) >= 0;
          html += '<div class="tools"><span class="label">선택: ' + esc(nickOf(S.pick)) + '</span>' +
            (ps.alt ? '<button class="btn small" data-act="conv">' + (isConv ? '본캐(' + esc(ps.nick) + ')로 되돌리기' : '서포터 캐릭터(' + esc(ps.alt.nick) + ')로 바꾸기') + '</button>' : '') +
            '<button class="btn small" data-act="to-wait">대기로 내리기</button><button class="btn small" data-act="unpick">선택 해제</button></div>';
        }
      }
      html += '</div>';
      if (S.power) {
        var pw = S.power;
        html += '<div class="card stack power"><div class="between"><b>전투력 ' + pw.checked + '명 다시 조회 · 바뀐 캐릭터 ' + pw.changed.length + '개</b>' +
          '<button class="link" style="min-height:28px" data-act="power-close">닫기</button></div>';
        if (pw.changed.length) {
          html += '<div class="names">' + pw.changed.map(function (c) {
            return '<span>' + esc(c.nick) + ' ' + num(c.before) + ' → <b>' + num(c.after) + '</b></span>';
          }).join('') + '</div><p class="note">파티 배치는 그대로입니다. 전투력순으로 다시 짜려면 다시 편성을 눌러 주세요.</p>';
        }
        if (pw.failed.length) html += '<p class="note">조회 안 됨: ' + esc(pw.failed.join(', ')) + '</p>';
        if (pw.limited) html += '<div class="banner">조회 한도에 걸려 ' + pw.checked + '명만 반영했습니다. 1분 뒤 다시 눌러 주세요.</div>';
        html += '</div>';
      }
    } else {
      html += '<p class="note">' + (w.gather ? esc(w.gather) + ' · ' : '') +
        '출발 전에 파티를 먼저 맺어 주세요. 길드 소집을 신청한 뒤 파티를 바꾸면 매칭이 취소됩니다.</p>';
    }
    if (S.copyText) {
      html += '<div class="copybox stack"><textarea rows="' + Math.min(16, S.copyText.split('\n').length + 1) + '" readonly aria-label="편성표 글">' + esc(S.copyText) + '</textarea></div>';
    }

    // 편성 평균은 파티 카드 바로 위에 (편성표와 한 화면에 잡히게)
    html += avgBox + '<div class="board' + (admin ? ' edit' : '') + '">';
    v.parties.forEach(function (p) {
      var has = p.members.some(function (m) { return m.id === meId; });
      html += '<section class="party' + (has ? ' mine' : '') + '" data-party="' + p.index + '">' +
        '<div class="party-head"><h2>' + p.title + (has ? ' · 내 파티' : '') + '</h2>' +
        '<div class="syn">' + p.syn.map(function (s) { return '<span' + (p.over.indexOf(s) >= 0 ? ' class="w"' : '') + '>' + esc(s) + (p.count[s] > 1 ? ' x' + p.count[s] : '') + '</span>'; }).join('') + p.warn.map(function (s) { return '<span class="w">' + esc(s) + '</span>'; }).join('') + '</div></div>' +
        '<div class="party-avg"><span>전체 평균 <b>' + num(p.avgAll) + '</b></span><span>딜러 평균 <b>' + num(p.avg) + '</b></span></div>' +
        '<div class="members">' + (p.members.length ? p.members.map(function (m) { return memberHtml(m, admin, meId); }).join('') : '<p class="note" style="padding:14px 4px">빈 파티</p>') + '</div></section>';
    });
    html += '</div>';
    if (admin || v.wait.length) {
      html += '<section class="waitbox' + (admin ? ' edit' : '') + '" data-wait="1"><h2>대기 ' + v.wait.length + '명</h2>';
      if (!v.wait.length) html += '<div class="members"><p class="note">대기 인원이 없습니다.</p></div>';
      [['S', '서포터'], ['D', '딜러']].forEach(function (g) {
        var list = v.wait.filter(function (m) { return m.role === g[0]; });
        if (!list.length) return;
        html += '<div class="waitrow"><p class="label">' + g[1] + ' ' + list.length + '명</p><div class="members">' + list.map(function (m) { return memberHtml(m, admin, meId); }).join('') + '</div></div>';
      });
      html += '</section>';
    }
    return html + '</main>';
  }
  // 편성 저장: 화면은 바로 바꾸고 서버 저장은 순서대로 한 번씩
  var saveChain = Promise.resolve();
  var saveTimer = null;
  function setSaveNote(t) {
    S.saveNote = t;
    var el = document.getElementById('saved');
    if (el) el.textContent = t;
  }
  function sendLayout() {
    clearTimeout(saveTimer);
    saveTimer = null;
    var snap = S.data && S.data.layout;
    if (!snap) return saveChain;
    saveChain = saveChain.then(function () { return api('save_layout', { layout: snap }); }).then(function () {
      if (S.data && canon(S.data.layout) === canon(snap)) setSaveNote('저장됨');
    }, function (e) { setSaveNote('저장 실패'); toast(e.message); });
    return saveChain;
  }
  // 아직 보내지 않은 변경이 있으면 지금 보내고, 저장이 끝나기를 기다린다
  function flushSave() { return saveTimer ? sendLayout() : saveChain; }
  function setLayout(layout, now) {
    if (S.trial) { S.trial.layout = layout; S.copyText = ''; render(); return; }
    S.data.layout = layout;
    S.copyText = '';
    setSaveNote('저장 중');
    clearTimeout(saveTimer);
    saveTimer = null;
    if (now) sendLayout(); else saveTimer = setTimeout(sendLayout, 350);
    render();
  }
  function compose(useSyn) {
    var d = S.data;
    var r = L.autoLayout(d.signups, slotNow(), d.guilds.main, useSyn);
    S.pick = null;
    setLayout(r.layout, true);
    return r;
  }
  // 편성 화면에 들어올 때: 처음이면 자동 편성, 신청이 바뀌었으면 저장된 배치를 맞춤
  function ensureLayout() {
    var d = S.data;
    if (S.trial && (!d || !isAdmin() || !d.week.days.some(function (x) { return x.date === S.trial.slot.split('/')[0]; }))) S.trial = null;
    var slot = slotNow();
    if (!d || !isAdmin() || !slot) return;
    if (!layNow()) { compose(true); return; }
    var rec = L.reconcile(layNow(), d.signups, slot);
    if (canon(rec) !== canon(layNow())) setLayout(rec, true);
  }
  function applyMove(next) {
    S.pick = null;
    if (next) setLayout(next); else render();
  }

  // ---------- 화면: 비밀번호 변경 (관리자) ----------
  function viewPassword() {
    var who = S.pwTarget === 'admin' ? '관리자' : '길드원';
    return '<main class="phone">' +
      '<div class="head"><div><p class="eyebrow"><a href="#/">← ' + esc(S.data.week.label) + '</a></p><h1>비밀번호 변경</h1></div></div>' +
      '<form class="card stack" data-form="password">' +
      '<div class="tabs" role="group" aria-label="바꿀 비밀번호">' +
      '<button type="button" class="chipbtn' + (S.pwTarget === 'admin' ? ' on' : '') + '" data-act="pw-target" data-v="admin" aria-pressed="' + (S.pwTarget === 'admin') + '">관리자 비밀번호</button>' +
      '<button type="button" class="chipbtn' + (S.pwTarget === 'member' ? ' on' : '') + '" data-act="pw-target" data-v="member" aria-pressed="' + (S.pwTarget === 'member') + '">길드원 비밀번호</button></div>' +
      '<label class="label" for="pw-cur">현재 관리자 비밀번호</label>' +
      '<input id="pw-cur" class="input" type="password" autocomplete="current-password" maxlength="64" required>' +
      '<label class="label" for="pw-next" id="pw-next-label">새 ' + who + ' 비밀번호</label>' +
      '<input id="pw-next" class="input" type="password" autocomplete="new-password" minlength="4" maxlength="64" required>' +
      '<label class="label" for="pw-next2">새 비밀번호 한 번 더</label>' +
      '<input id="pw-next2" class="input" type="password" autocomplete="new-password" minlength="4" maxlength="64" required>' +
      '<p class="err" id="pw-err">' + esc(S.pwErr) + '</p>' +
      '<button class="btn primary big" id="pw-submit">' + who + ' 비밀번호 변경</button>' +
      '</form>' +
      '<p class="note">4자 이상으로 정해 주세요. 관리자와 길드원 비밀번호는 서로 달라야 합니다.<br>바꾸면 예전 비밀번호로 들어와 있던 사람은 새 비밀번호로 다시 입장해야 합니다.</p>' +
      '</main>';
  }

  // ---------- 모달: 일정 설정 (관리자) ----------
  var SCHED_DAYS = [['fri', '금요일'], ['sun', '일요일'], ['tue', '화요일']];
  function viewSched() {
    var m = S.sched;
    var html = '<div class="overlay" data-act="modal-close"><div class="modal" role="dialog" aria-modal="true" aria-label="일정 설정" data-modal>' +
      '<div class="between"><h2>일정 설정</h2><button class="x" data-act="modal-close" aria-label="닫기">×</button></div>';
    SCHED_DAYS.forEach(function (k) {
      html += '<div class="stack" style="gap:8px"><div class="between"><p class="label">' + k[1] + '</p><span class="note">' + (m.days[k[0]].length ? esc(hoursText(m.days[k[0]])) : '신청 안 받음') + '</span></div><div class="hourchips">';
      for (var h = 10; h <= 23; h++) {
        var on = m.days[k[0]].indexOf(h) >= 0;
        html += '<button type="button" class="chipbtn' + (on ? ' on' : '') + '" data-act="sched-hour" data-v="' + k[0] + '/' + h + '" aria-pressed="' + on + '">' + h + '</button>';
      }
      html += '</div></div>';
    });
    html += '<div class="stack" style="gap:8px"><p class="label">적용</p><div class="row" style="flex-wrap:wrap;align-items:center;gap:8px 16px">' +
      '<div class="seg"><button type="button" class="' + (m.scope === 'now' ? 'on' : '') + '" data-act="sched-scope" data-v="now">이번 주부터</button>' +
      '<button type="button" class="' + (m.scope === 'next' ? 'on' : '') + '" data-act="sched-scope" data-v="next">다음 주부터</button></div>' +
      (m.scope === 'now' ? '<label class="tick"><input type="checkbox" data-change="sched-once"' + (m.once ? ' checked' : '') + '>이번 주만 적용</label>' : '') + '</div></div>' +
      '<div class="row" style="justify-content:flex-end"><button class="btn small" data-act="modal-close">닫기</button><button class="btn small dark" data-act="sched-save">저장</button></div>' +
      '</div></div>';
    return html;
  }

  // ---------- 모달: 직업 설정 (관리자) ----------
  // 직업마다 직각 · 구분(사멸·타대) · 줄임말을 정해 두면 파티 편성표에 그대로 보인다
  var ROOTS = ['전사', '무도가', '헌터', '마법사', '암살자', '스페셜리스트'];
  function bRoots(rows) {
    var out = ROOTS.slice();
    rows.forEach(function (r) { if (out.indexOf(r.root) < 0) out.push(r.root); });
    return out;
  }
  // 신청자가 쓰는 직각 가운데 설정에 없는 것 (딜러만)
  function bMissing(rows) {
    var seen = {};
    S.data.signups.forEach(function (s) {
      if (s.role !== 'D' || !s.ark || L.build(s, rows)) return;
      var name = s.ark.title || (s.ark.nodes || [])[0];
      if (!name) return;
      var k = s.cls + '/' + name;
      seen[k] = seen[k] || { cls: s.cls, name: name, n: 0 };
      seen[k].n++;
    });
    return Object.keys(seen).map(function (k) { return seen[k]; });
  }
  function bSync() {
    if (!S.builds) return;
    Array.prototype.forEach.call(document.querySelectorAll('[data-b]'), function (el) {
      var p = el.getAttribute('data-b').split('/');
      if (S.builds.rows[+p[0]]) S.builds.rows[+p[0]][p[1]] = el.value.trim();
    });
  }
  function viewBuilds() {
    var m = S.builds;
    var html = '<div class="overlay" data-act="modal-close"><div class="modal wide builds" role="dialog" aria-modal="true" aria-label="직업 설정" data-modal>' +
      '<div class="between"><h2>직업 설정</h2><button class="x" data-act="modal-close" aria-label="닫기">×</button></div>';
    var miss = bMissing(m.rows);
    if (miss.length) {
      html += '<div class="stack" style="gap:8px"><p class="label">신청자가 쓰는데 설정에 없는 직각</p><div class="names">' + miss.map(function (x, i) {
        return '<button type="button" class="chipbtn" data-act="builds-add-miss" data-v="' + i + '">' + esc(x.cls) + ' · ' + esc(x.name) + ' ' + x.n + '명 <b>추가</b></button>';
      }).join('') + '</div></div>';
    }
    html += '<div class="broots" data-keep="broots">';
    bRoots(m.rows).forEach(function (root) {
      var open = !!m.open[root];
      var idx = [];
      m.rows.forEach(function (r, i) { if (r.root === root) idx.push(i); });
      html += '<section class="broot"><button type="button" class="broot-head" data-act="builds-toggle" data-v="' + esc(root) + '" aria-expanded="' + open + '"><b>' + esc(root) + '</b><span>' + idx.length + '</span><i>' + (open ? '접기' : '펼치기') + '</i></button>';
      if (open) {
        html += '<div class="brows">' + (idx.length ? '<div class="brow head"><span>직업</span><span>직각</span><span>구분</span><span>줄임말</span><span>시너지</span><span></span></div>' : '');
        idx.forEach(function (i) {
          var r = m.rows[i];
          var inp = function (f, max, extra) { return '<input class="input small" data-b="' + i + '/' + f + '" maxlength="' + max + '" value="' + esc(r[f]) + '" aria-label="' + ({ cls: '직업', name: '직각', type: '구분', short: '줄임말' })[f] + '"' + (extra || '') + '>'; };
          html += '<div class="brow">' + inp('cls', 12) + inp('name', 20) +
            '<select class="input small" data-b="' + i + '/type" aria-label="구분">' + ['', '타대', '사멸'].concat(r.type && r.type !== '타대' && r.type !== '사멸' ? [r.type] : []).map(function (t) {
              return '<option value="' + esc(t) + '"' + (t === r.type ? ' selected' : '') + '>' + esc(t || '선택') + '</option>';
            }).join('') + '</select>' + inp('short', 8) +
            '<button type="button" class="input small bsynbtn' + (m.pop === i ? ' on' : '') + '" data-act="builds-syn" data-v="' + i + '" aria-expanded="' + (m.pop === i) + '" aria-label="시너지"><span>' + esc((r.syn || []).join('·') || '선택') + '</span><i>▾</i></button>' +
            '<button type="button" class="x" data-act="builds-del" data-v="' + i + '" aria-label="삭제">×</button></div>';
          if (m.pop === i) {
            html += '<div class="bsyn">' + L.ORDER.concat((r.syn || []).filter(function (x) { return L.ORDER.indexOf(x) < 0; })).map(function (x) {
              return '<label class="tick"><input type="checkbox" data-change="b-syn" data-v="' + i + '/' + esc(x) + '"' + ((r.syn || []).indexOf(x) >= 0 ? ' checked' : '') + '>' + esc(x) + '</label>';
            }).join('') + '</div>';
          }
        });
        html += '<button type="button" class="btn small" data-act="builds-add" data-v="' + esc(root) + '">추가</button></div>';
      }
      html += '</section>';
    });
    html += '</div><div class="row" style="justify-content:flex-end"><button class="btn small" data-act="modal-close">닫기</button><button class="btn small dark" data-act="builds-save">저장</button></div></div></div>';
    return html;
  }

  // ---------- 모달: 불편사항 접수 (길드원·관리자) ----------
  function fbButton() { return '<button class="btn small sky" data-act="fb-open">불편사항 접수</button>'; }
  function fbOwner() {
    var k = store.get('wb_fb_owner');
    if (!k) {
      k = Array.prototype.map.call(crypto.getRandomValues(new Uint8Array(16)), function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
      store.set('wb_fb_owner', k);
    }
    return k;
  }
  function fbLoad() {
    return api('feedback_list', { owner: fbOwner() }).then(function (r) { if (S.fb) { S.fb.items = r.items; S.fb.hook = r.hook; S.fb.hookTail = r.hookTail; S.fb.mention = r.mention; S.fb.doneDm = r.doneDm; S.fb.bot = r.bot; S.fb.loading = false; render(); } },
      function (e) { if (S.fb) { S.fb.loading = false; S.fb.items = S.fb.items || []; render(); } toast(e.message); });
  }
  function fbDate(iso) { var t = new Date(Date.parse(iso) + 9 * HOUR); return (t.getUTCMonth() + 1) + '월 ' + t.getUTCDate() + '일'; }
  function viewFb() {
    var m = S.fb;
    var html = '<div class="overlay" data-act="modal-close"><div class="modal wide" role="dialog" aria-modal="true" aria-label="불편사항 접수" data-modal>';
    if (m.form) {
      var f = m.form;
      html += '<div class="between"><h2>' + (f.id ? '요청 수정' : '개선 요청') + '</h2><button class="x" data-act="modal-close" aria-label="닫기">×</button></div>' +
        '<form class="stack" data-form="fb" style="gap:14px">' +
        '<div class="stack" style="gap:6px"><label class="label" for="fb-title">제목</label><input id="fb-title" class="input" maxlength="80" required value="' + esc(f.title) + '"></div>' +
        '<div class="stack" style="gap:6px"><label class="label" for="fb-body">내용</label><textarea id="fb-body" class="input area" maxlength="3000" required>' + esc(f.body) + '</textarea></div>' +
        '<div class="stack" style="gap:6px"><p class="label">캡쳐·예시 <span class="note">선택</span></p><div class="shots" id="fb-drop">' +
        f.images.map(function (src, i) { return '<div class="shot"><img src="' + esc(src) + '" alt="캡쳐 ' + (i + 1) + '"><button type="button" data-act="fb-img-del" data-v="' + i + '" aria-label="캡쳐 ' + (i + 1) + ' 빼기">×</button></div>'; }).join('') +
        (f.images.length < 5 ? '<label class="shot add"><input type="file" accept="image/*" multiple data-change="fb-file" hidden>사진 추가</label>' : '') + '</div>' +
        '<p class="note">파일을 끌어다 놓거나 복사한 캡쳐를 붙여넣어도 됩니다. 5장까지.</p></div>' +
        '<p class="err">' + esc(f.err || '') + '</p>' +
        '<div class="row" style="justify-content:flex-end"><button type="button" class="btn small" data-act="fb-back">목록으로</button><button class="btn small dark"' + (f.busy ? ' disabled' : '') + '>' + (f.id ? '수정' : '등록') + '</button></div></form>';
    } else {
      var tabs = [['open', '열린 요청'], ['doing', '진행중'], ['all', '전체']];
      var items = (m.items || []).filter(function (x) { return m.tab === 'all' ? true : m.tab === 'doing' ? x.status === '진행중' : x.status !== '완료'; });
      html += '<div class="between"><h2>불편사항 접수</h2><button class="x" data-act="modal-close" aria-label="닫기">×</button></div>' +
        '<div class="callout">오랜 시간 처리가 안 되고 있거나 급한 버그 등의 문의는 <b>“이늠시끼”</b>에게 DM 주세요.</div>' +
        '<div class="between" style="align-items:center"><div class="seg">' + tabs.map(function (t) { return '<button type="button" class="' + (m.tab === t[0] ? 'on' : '') + '" data-act="fb-tab" data-v="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</div>' +
        '<button class="btn small dark" data-act="fb-new">+ 개선 요청하기</button></div><div class="fblist">';
      if (m.loading && !m.items) html += '<p class="empty">불러오는 중</p>';
      else if (!items.length) html += '<p class="empty">' + (m.tab === 'all' ? '아직 접수된 요청이 없습니다.' : '해당하는 요청이 없습니다.') + '</p>';
      items.forEach(function (x) {
        var open = m.open === x.id;
        html += '<div class="fbitem' + (open ? ' open' : '') + '"><button type="button" class="fbhead" data-act="fb-toggle" data-v="' + x.id + '" aria-expanded="' + open + '">' +
          '<span class="tag st-' + (x.status === '접수' ? 'new' : x.status === '진행중' ? 'doing' : 'done') + '">' + esc(x.status) + '</span>' +
          '<b>' + esc(x.title) + '</b><span class="note">' + esc(x.author) + ' · ' + fbDate(x.at) + (x.images ? ' · 캡쳐 ' + x.images : '') + '</span></button>';
        if (open) {
          html += '<div class="fbbody"><p>' + esc(x.body) + '</p>';
          if (x.images) {
            var imgs = m.imgs[x.id];
            html += imgs ? '<div class="fbimgs">' + imgs.map(function (src) { return '<img src="' + esc(src) + '" alt="첨부한 캡쳐">'; }).join('') + '</div>' : '<p class="note">캡쳐 불러오는 중</p>';
          }
          if (x.canEdit) html += '<div class="row"><button class="btn small" data-act="fb-edit" data-v="' + x.id + '">수정</button><button class="btn small" data-act="fb-del" data-v="' + x.id + '">삭제</button></div>';
          html += '</div>';
        }
        html += '</div>';
      });
      html += '</div>';
    }
    return html + '</div></div>';
  }
  // ---------- 화면: 불편사항 처리 (주소를 아는 관리자만, 어디에도 연결하지 않음) ----------
  function viewInbox() {
    var m = S.fb || { items: [], imgs: {}, tab: 'new' };
    var all = m.items || [];
    var count = function (st) { return all.filter(function (x) { return x.status === st; }).length; };
    var tabs = [['new', '접수', count('접수')], ['doing', '진행중', count('진행중')], ['done', '완료', count('완료')], ['all', '전체', all.length]];
    var want = { new: '접수', doing: '진행중', done: '완료' }[m.tab];
    var items = all.filter(function (x) { return !want || x.status === want; });
    var html = '<main class="page"><div class="head"><div><a class="back" href="#/">← ' + esc(S.data.week.label) + '</a><h1>불편사항 처리</h1></div></div>' +
      '<div class="card stack" style="gap:10px"><div class="between" style="align-items:center"><span id="fbhook-state"><b>접수 알림</b> <span class="note">' + (m.hook ? '디스코드 등록됨 · 주소 끝자리 ' + esc(m.hookTail || '') : '등록된 디스코드 주소 없음') + '</span></span>' +
      (m.hook ? '<button class="btn small" data-act="fbhook-clear">등록 해제</button>' : '') + '</div>' +
      '<form class="row" data-form="fbhook"><input id="fbhook" class="input small" style="flex:1" type="url" autocomplete="off" spellcheck="false" maxlength="300" placeholder="https://discord.com/api/webhooks/…" required><button class="btn small dark">저장</button></form>' +
      '<p class="err" id="fbhook-err"></p>' +
      '<form class="row" data-form="fbmention" style="align-items:center"><label class="note" for="fbmention" style="flex:none">멘션할 디스코드 사용자 ID</label><input id="fbmention" class="input small" style="flex:1" inputmode="numeric" autocomplete="off" maxlength="20" placeholder="숫자 17~20자리 (비우면 멘션 없음)" value="' + esc(m.mention || '') + '"><button class="btn small">저장</button></form>' +
      '<p class="err" id="fbmention-err"></p>' +
      '<form class="row" data-form="fbdonedm" style="align-items:center"><label class="note" for="fbdonedm" style="flex:none">완료하면 DM 받을 사용자 ID</label><input id="fbdonedm" class="input small" style="flex:1" inputmode="numeric" autocomplete="off" maxlength="20" placeholder="숫자 17~20자리 (비우면 DM 없음)" value="' + esc(m.doneDm || '') + '"><button class="btn small">저장</button></form>' +
      '<p class="err" id="fbdonedm-err">' + (m.doneDm && m.bot === false ? '봇 토큰(DISCORD_BOT_TOKEN)이 아직 등록되지 않아 DM이 가지 않습니다.' : '') + '</p></div>' +
      '<div class="seg" style="align-self:flex-start">' + tabs.map(function (t) { return '<button type="button" class="' + (m.tab === t[0] ? 'on' : '') + '" data-act="fb-tab" data-v="' + t[0] + '">' + t[1] + ' ' + t[2] + '</button>'; }).join('') + '</div><div class="fblist">';
    if (m.loading && !m.items) html += '<p class="empty">불러오는 중</p>';
    else if (!items.length) html += '<p class="empty">해당하는 요청이 없습니다.</p>';
    items.forEach(function (x) {
      var open = m.open === x.id;
      html += '<div class="fbitem card' + (open ? ' open' : '') + '" style="padding:0"><button type="button" class="fbhead" data-act="fb-toggle" data-v="' + x.id + '" aria-expanded="' + open + '">' +
        '<span class="tag st-' + (x.status === '접수' ? 'new' : x.status === '진행중' ? 'doing' : 'done') + '">' + esc(x.status) + '</span>' +
        '<b>' + esc(x.title) + '</b><span class="note">' + esc(x.author) + ' · ' + fbDate(x.at) + (x.images ? ' · 캡쳐 ' + x.images : '') + '</span></button>';
      if (open) {
        html += '<div class="fbbody"><p>' + esc(x.body) + '</p>';
        if (x.images) {
          var imgs = m.imgs[x.id];
          html += imgs ? '<div class="fbimgs">' + imgs.map(function (src) { return '<img src="' + esc(src) + '" alt="첨부한 캡쳐">'; }).join('') + '</div>' : '<p class="note">캡쳐 불러오는 중</p>';
        }
        html += '<div class="between" style="align-items:center"><div class="seg">' + ['접수', '진행중', '완료'].map(function (st) {
          return '<button type="button" class="' + (x.status === st ? 'on' : '') + '" data-act="fb-status" data-v="' + x.id + '/' + st + '">' + st + '</button>';
        }).join('') + '</div><button class="btn small" data-act="fb-del" data-v="' + x.id + '">삭제</button></div></div>';
      }
      html += '</div>';
    });
    return html + '</div></main>';
  }

  // 적던 글이 다시 그릴 때 사라지지 않게 화면 값을 먼저 담아 둔다
  function fbSync() {
    if (!S.fb || !S.fb.form) return;
    var t = document.getElementById('fb-title');
    var b = document.getElementById('fb-body');
    if (t) S.fb.form.title = t.value;
    if (b) S.fb.form.body = b.value;
  }
  // 사진을 줄여서(긴 쪽 1600) 붙인다
  function fbShrink(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        var out = '';
        [[1600, 0.82], [1280, 0.7], [1000, 0.6]].some(function (step) {
          var k = Math.min(1, step[0] / Math.max(img.width, img.height));
          var c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(img.width * k));
          c.height = Math.max(1, Math.round(img.height * k));
          var ctx = c.getContext('2d');
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, c.width, c.height);
          ctx.drawImage(img, 0, 0, c.width, c.height);
          out = c.toDataURL('image/jpeg', step[1]);
          return out.length <= 850000;
        });
        if (out.length <= 850000) resolve(out); else reject(new Error('사진이 너무 큽니다'));
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('사진 파일만 붙일 수 있습니다')); };
      img.src = url;
    });
  }
  function fbAddFiles(files) {
    if (!S.fb || !S.fb.form) return;
    var list = Array.prototype.filter.call(files || [], function (x) { return x && /^image\//.test(x.type); });
    if (!list.length) { toast('사진 파일만 붙일 수 있습니다'); return; }
    var room = 5 - S.fb.form.images.length;
    if (list.length > room) toast('캡쳐는 5장까지 붙일 수 있습니다');
    list.slice(0, Math.max(0, room)).reduce(function (chain, file) {
      return chain.then(function () { return fbShrink(file); }).then(function (src) {
        if (S.fb && S.fb.form && S.fb.form.images.length < 5) { S.fb.form.images.push(src); render(); }
      }, function (e) { toast(e.message); });
    }, Promise.resolve());
  }

  // ---------- 그리기·이동 ----------
  function route() { return (location.hash || '#/').replace(/^#\/?/, '').split('?')[0]; }
  function render() {
    fbSync();
    var focus = document.activeElement && document.activeElement.id;
    var keep = {};
    Array.prototype.forEach.call(app.querySelectorAll('[data-keep]'), function (el) { keep[el.getAttribute('data-keep')] = [el.scrollLeft, el.scrollTop]; });
    var html;
    if (!S.token) html = viewGate();
    else if (!S.data) html = '<main class="phone"><p class="empty">불러오는 중</p></main>';
    else {
      var r = route();
      if ((r === 'slots' || r === 'password') && !isAdmin()) r = '';
      // 처리 화면 주소로 왔는데 관리자가 아니면, 홈으로 돌리지 않고 그 자리에서 관리자 비밀번호를 받는다
      if (r === 'inbox' && !isAdmin()) html = viewGate(true);
      else if (r === 'signup') { if (!S.su) S.su = newSignup(); html = viewSignup(); }
      else if (r === 'slots') html = viewSlots();
      else if (r === 'parties') html = viewParties();
      else if (r === 'password') html = viewPassword();
      else if (r === 'inbox') html = viewInbox();
      else html = viewHome();
    }
    if (S.token && S.data) {
      if (S.sched && isAdmin()) html += viewSched();
      else if (S.builds && isAdmin()) html += viewBuilds();
      else if (S.fb && !S.fb.page) html += viewFb();
    }
    app.innerHTML = html;
    document.body.style.overflow = S.token && S.data && (S.sched || S.builds || (S.fb && !S.fb.page)) ? 'hidden' : '';
    if (focus === 'fb-title' || focus === 'fb-body') { var back = document.getElementById(focus); if (back) { back.focus(); try { back.setSelectionRange(back.value.length, back.value.length); } catch (e) { /* 무시 */ } } }
    Array.prototype.forEach.call(app.querySelectorAll('[data-keep]'), function (el) {
      var k = keep[el.getAttribute('data-keep')];
      if (k) { el.scrollLeft = k[0]; el.scrollTop = k[1]; }
    });
  }
  // 화면을 옮길 때마다 최신 현황을 다시 받아 온다
  function enter() {
    S.pick = null;
    S.copyText = '';
    S.saveNote = '';
    S.power = null;
    S.pwErr = '';
    if (!S.token) { render(); return; }
    var r = route();
    if (r !== 'signup') S.su = null;
    if (r !== 'parties') S.trial = null;
    S.sched = null;
    S.builds = null;
    S.fb = null;
    if (r === 'inbox') { S.fb = { page: true, tab: 'new', items: null, loading: true, open: null, imgs: {}, form: null }; if (S.token) fbLoad(); }
    render();
    flushSave().then(refresh).then(function () {
      if (route() === 'parties') ensureLayout();
      render();
      if (route() === 'signup' && S.su && !S.su.roster && S.su.name && !S.su.loading && !(S.data.week.closed && !isAdmin())) lookup(S.su.name);
    }, function (e) { if (S.token) toast(e.message); });
    window.scrollTo(0, 0);
  }

  // ---------- 동작 ----------
  var acts = {
    logout: function () {
      var t = S.token;
      fetch(API, { method: 'POST', headers: { 'content-type': 'text/plain;charset=UTF-8' }, body: JSON.stringify({ action: 'logout', token: t }) }).catch(function () { /* 나가기는 화면에서 바로 처리 */ });
      store.del('wb_me');
      leave('');
      if (route()) location.hash = '#/';
    },
    // 신청
    'su-pick': function (v) {
      var c = suChar(v);
      S.su.pick = v;
      S.su.role = c && c.sup ? 'S' : 'D';
      S.su.alt = null;
      render();
    },
    'su-role': function (v) { S.su.role = v; if (v === 'S') S.su.alt = null; render(); },
    'su-altpick': function (v) { S.su.alt = v; render(); },
    'su-day': function (v) { S.su.day = +v; render(); },
    'su-slot': function (v) { S.su.slots[v] = !S.su.slots[v]; render(); },
    'su-allday': function () {
      var day = S.data.week.days[S.su.day];
      var keys = [];
      dayHours(day).forEach(function (h) { keys.push(day.date + '/' + h); });
      var all = keys.every(function (k) { return S.su.slots[k]; });
      keys.forEach(function (k) { S.su.slots[k] = !all; });
      render();
    },
    'su-more': function () { lookup(S.su.name, true); },
    'su-edit': function () { var name = S.su.done.nick; S.su = newSignup(); S.su.name = name; render(); lookup(name); },
    'su-submit': function () {
      var su = S.su;
      run(api('signup', { name: su.pick, role: su.role, alt: su.role === 'D' ? su.alt : null, slots: suSlots() })).then(function (r) {
        // 본인 신청만 '내 신청'으로 기억 (관리자가 대신 넣은 신청은 제외)
        if (!isAdmin()) store.set('wb_me', su.roster.rosterKey);
        su.done = r.signup;
        render();
        window.scrollTo(0, 0);
        refresh();
      }, function () { /* 안내는 run에서 */ });
    },
    'su-cancel': function () {
      if (!confirm('신청을 취소할까요?')) return;
      run(api('cancel', { rosterKey: S.su.roster.rosterKey }), '신청을 취소했습니다').then(function () {
        store.del('wb_me');
        S.su = null;
        location.hash = '#/';
      }, function () { /* 안내는 run에서 */ });
    },
    // 시간 확정
    'slot-sel': function (v) { S.sel = v; render(); },
    'modal-close': function (v, el, e) {
      if (e && el.classList.contains('overlay') && e.target !== el) return;
      if (S.fb && S.fb.form && (S.fb.form.title || S.fb.form.body || S.fb.form.images.length)) { fbSync(); if (!confirm('적던 내용을 지우고 닫을까요?')) return; }
      if (S.builds) { bSync(); if (S.builds.was !== JSON.stringify(S.builds.rows) && !confirm('바꾼 내용을 저장하지 않고 닫을까요?')) return; }
      S.sched = null;
      S.builds = null;
      S.fb = null;
      render();
    },
    'builds-open': function () {
      var rows = S.data.builds.map(function (r) { return { root: r.root, cls: r.cls, name: r.name, type: r.type, short: r.short, syn: (r.syn || []).slice() }; });
      S.builds = { rows: rows, open: {}, pop: null, was: JSON.stringify(rows) };
      render();
    },
    'builds-toggle': function (v) { bSync(); S.builds.open[v] = !S.builds.open[v]; S.builds.pop = null; render(); },
    'builds-syn': function (v) { bSync(); S.builds.pop = S.builds.pop === +v ? null : +v; render(); },
    'builds-add': function (v) {
      bSync();
      S.builds.rows.push({ root: v, cls: '', name: '', type: '', short: '', syn: [] });
      S.builds.pop = null;
      render();
      var all = document.querySelectorAll('[data-b="' + (S.builds.rows.length - 1) + '/cls"]');
      if (all[0]) all[0].focus();
    },
    'builds-add-miss': function (v) {
      bSync();
      var x = bMissing(S.builds.rows)[+v];
      if (!x) return;
      var same = S.builds.rows.filter(function (r) { return r.cls === x.cls; })[0];
      var root = same ? same.root : '기타';
      S.builds.rows.push({ root: root, cls: x.cls, name: x.name, type: '', short: '', syn: same ? (same.syn || []).slice() : [] });
      S.builds.pop = null;
      S.builds.open[root] = true;
      render();
    },
    'builds-del': function (v) { bSync(); S.builds.rows.splice(+v, 1); S.builds.pop = null; render(); },
    'builds-save': function () {
      bSync();
      var rows = S.builds.rows;
      var bad = rows.filter(function (r) { return !r.cls; })[0];
      if (bad) { S.builds.open[bad.root] = true; render(); toast('직업이 비어 있는 줄이 있습니다. 채우거나 삭제해 주세요'); return; }
      run(api('set_builds', { builds: rows }).then(function () { S.builds = null; return refresh(); }), '직업 설정을 저장했습니다').then(render, function () { render(); });
    },
    'sched-open': function () {
      var days = { fri: [], sun: [], tue: [] };
      (S.data.week.allDays || []).forEach(function (d, i) { days[SCHED_DAYS[i][0]] = d.off ? [] : dayHours(d).filter(function (h) { return h >= 10; }); });
      S.sched = { days: days, scope: 'now', once: !!S.data.week.schedOnce };
      render();
    },
    'sched-hour': function (v) {
      var p = v.split('/');
      var list = S.sched.days[p[0]];
      var i = list.indexOf(+p[1]);
      if (i >= 0) list.splice(i, 1); else list.push(+p[1]);
      list.sort(function (x, y) { return x - y; });
      render();
    },
    'sched-scope': function (v) { S.sched.scope = v; render(); },
    'sched-save': function () {
      var m = S.sched;
      if (!SCHED_DAYS.some(function (k) { return m.days[k[0]].length; })) { toast('하루는 열어 두어야 합니다'); return; }
      S.sel = null;
      run(api('set_schedule', { days: m.days, scope: m.scope, once: m.scope === 'now' && m.once }).then(function () { S.sched = null; return refresh(); }),
        m.scope === 'next' ? '다음 주부터 적용합니다' : '일정을 바꿨습니다').then(render, function () { render(); });
    },
    'fb-open': function () { S.fb = { tab: 'open', items: null, loading: true, open: null, imgs: {}, form: null }; render(); fbLoad(); },
    'fb-tab': function (v) { S.fb.tab = v; render(); },
    'fb-new': function () { S.fb.form = { id: null, title: '', body: '', images: [], err: '' }; render(); var t = document.getElementById('fb-title'); if (t) t.focus(); },
    'fb-back': function () { fbSync(); S.fb.form = null; render(); },
    'fb-toggle': function (v) {
      S.fb.open = S.fb.open === v ? null : v;
      render();
      var item = (S.fb.items || []).filter(function (x) { return x.id === v; })[0];
      if (S.fb.open && item && item.images && !S.fb.imgs[v]) {
        api('feedback_images', { id: v }).then(function (r) { if (S.fb) { S.fb.imgs[v] = r.images; render(); } }, function (e) { toast(e.message); });
      }
    },
    'fb-edit': function (v) {
      var item = (S.fb.items || []).filter(function (x) { return x.id === v; })[0];
      if (!item) return;
      var go = function (imgs) { S.fb.form = { id: v, title: item.title, body: item.body, images: imgs.slice(), err: '' }; render(); };
      if (!item.images) go([]);
      else if (S.fb.imgs[v]) go(S.fb.imgs[v]);
      else api('feedback_images', { id: v }).then(function (r) { if (S.fb) { S.fb.imgs[v] = r.images; go(r.images); } }, function (e) { toast(e.message); });
    },
    'fb-del': function (v) {
      if (!confirm('이 요청을 삭제할까요?')) return;
      run(api('feedback_delete', { id: v, owner: fbOwner() }).then(fbLoad), '삭제했습니다').then(null, function () { /* 안내는 run에서 */ });
    },
    'fb-status': function (v) {
      var p = v.split('/');
      run(api('feedback_status', { id: p[0], status: p[1] }).then(function (r) {
        if (r.dm === 'sent') toast('완료 처리하고 DM을 보냈습니다');
        else if (r.dm === 'failed') toast('완료 처리했지만 DM은 보내지 못했습니다');
        return fbLoad();
      })).then(null, function () { /* 안내는 run에서 */ });
    },
    'fbhook-clear': function () {
      if (!confirm('접수 알림 주소 등록을 해제할까요?')) return;
      run(api('feedback_hook', { url: '' }).then(fbLoad), '등록을 해제했습니다').then(null, function () { /* 안내는 run에서 */ });
    },
    'fb-img-del': function (v) { fbSync(); S.fb.form.images.splice(+v, 1); render(); },
    trial: function () {
      var d = S.data;
      S.trial = { slot: S.sel, layout: L.autoLayout(d.signups, S.sel, d.guilds.main, true).layout };
      location.hash = '#/parties';
    },
    'trial-confirm': function () {
      var t = S.trial;
      var p = t.slot.split('/');
      if (!confirm(slotLabel(t.slot) + '로 확정하고 지금 편성을 저장할까요? 길드원 신청이 마감됩니다.')) return;
      run(api('confirm', { date: p[0], hour: +p[1] }).then(function () { return api('save_layout', { layout: t.layout }); }).then(function () { S.trial = null; return refresh(); }),
        slotLabel(t.slot) + '로 확정했습니다').then(render, function () { /* 안내는 run에서 */ });
    },
    'deadline-open': function () { S.deadlineOpen = !S.deadlineOpen; render(); },
    confirm: function () {
      var p = S.sel.split('/');
      if (confirmedSlot() && !confirm(slotLabel(S.sel) + '로 바꾸면 짜 둔 편성이 지워집니다. 바꿀까요?')) return;
      run(api('confirm', { date: p[0], hour: +p[1] }).then(refresh), slotLabel(S.sel) + '로 확정했습니다').then(render, function () { /* 안내는 run에서 */ });
    },
    unconfirm: function () {
      if (!confirm('확정을 취소하면 짜 둔 편성이 지워지고 신청이 다시 열립니다(마감 전이라면). 취소할까요?')) return;
      run(api('unconfirm').then(refresh), '확정을 취소했습니다').then(render, function () { /* 안내는 run에서 */ });
    },
    'reset-week': function () {
      var n = S.data.signups.length;
      if (!confirm(S.data.week.label + ' 신청 ' + n + '건과 시간 확정·편성을 모두 지웁니다. 되돌릴 수 없습니다. 초기화할까요?')) return;
      var ids = S.data.signups.map(function (s) { return s.id; });
      var chain = api('unconfirm').then(function () { return api('set_meta', { opener: '', gather: '' }); });
      ids.forEach(function (id) { chain = chain.then(function () { return api('remove_signup', { id: id }); }); });
      S.sel = null;
      run(chain.then(refresh, function (e) { return refresh().then(function () { throw e; }); }), '이번 주를 초기화했습니다').then(render, function () { render(); });
    },
    remove: function (v) {
      if (!confirm(nickOf(v) + ' 님의 신청을 삭제할까요?')) return;
      run(api('remove_signup', { id: v }).then(refresh), '삭제했습니다').then(render, function () { /* 안내는 run에서 */ });
    },
    // 파티 편성
    recompose: function () {
      if (!confirm('직접 바꾼 배치가 사라집니다. 다시 편성할까요?')) return;
      var r = compose(layNow().syn !== false);
      toast('다시 편성했습니다' + (r.moved ? ' · 시너지 보정 ' + r.moved + '건' : ''));
    },
    'add-party': function () {
      var l = layNow();
      setLayout({ parties: l.parties.concat([[]]), wait: l.wait, conv: l.conv, syn: l.syn });
    },
    'refresh-power': function (v, el) {
      var l = layNow();
      var ids = l.wait.slice();
      l.parties.forEach(function (p) { ids = ids.concat(p); });
      el.textContent = '조회 중…';
      run(flushSave().then(function () { return api('refresh_power', { ids: ids }); }).then(function (r) { S.power = r; return refresh(); })).then(function () {
        render();
        toast(S.power.limited ? '조회 한도에 걸려 일부만 반영했습니다' : '전투력 ' + S.power.checked + '명을 다시 조회했습니다');
      }, function () { render(); });
    },
    'refresh-power-all': function (v, el) {
      // 시간 확정 화면: 이번 주 신청자 전원의 전투력을 지금 기준으로 다시 불러온다
      el.textContent = '조회 중…';
      el.disabled = true;
      var res;
      run(api('refresh_power', {}).then(function (r) { res = r; return refresh(); })).then(function () {
        render();
        var msg = '전투력 ' + res.checked + '명을 다시 조회했습니다 · 바뀐 캐릭터 ' + res.changed.length + '개';
        if (res.limited) msg = '조회 한도에 걸려 ' + res.total + '명 중 ' + res.checked + '명만 반영했습니다. 1분 뒤 다시 눌러 주세요';
        else if (res.failed.length) msg += ' · 조회 실패 ' + res.failed.length + '명';
        toast(msg);
      }, function () { render(); });
    },
    'power-close': function () { S.power = null; render(); },
    copy: function () {
      var text = copyTextOf(L.view(layNow(), S.data.signups));
      S.copyText = text;
      render();
      var done = function () { toast('편성표를 복사했습니다'); };
      var manual = function () { toast('아래 글을 길게 눌러 복사해 주세요'); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, manual); else manual();
    },
    publish: function () {
      var on = !S.data.week.published;
      // 저장이 끝난 뒤에 공개 상태를 바꾼다
      run(flushSave().then(function () { return api('publish', { on: on }); }).then(refresh), on ? '길드원에게 공개했습니다' : '공개를 내렸습니다').then(render, function () { /* 안내는 run에서 */ });
    },
    conv: function () {
      var l = layNow();
      var has = l.conv.indexOf(S.pick) >= 0;
      var conv = has ? l.conv.filter(function (x) { return x !== S.pick; }) : l.conv.concat([S.pick]);
      applyMove({ parties: l.parties, wait: l.wait, conv: conv, syn: l.syn });
    },
    'to-wait': function () { applyMove(L.toWait(layNow(), S.pick)); },
    unpick: function () { S.pick = null; render(); },
    // 비밀번호
    'pw-target': function (v) {
      S.pwTarget = v;
      // 입력한 값을 지우지 않도록 필요한 글자만 바꾼다
      var who = v === 'admin' ? '관리자' : '길드원';
      Array.prototype.forEach.call(app.querySelectorAll('[data-act="pw-target"]'), function (b) {
        var on = b.getAttribute('data-v') === v;
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', on);
      });
      document.getElementById('pw-next-label').textContent = '새 ' + who + ' 비밀번호';
      document.getElementById('pw-submit').textContent = who + ' 비밀번호 변경';
    }
  };

  var forms = {
    fbdonedm: function (f) {
      app.classList.add('busy');
      api('feedback_done_dm', { id: f.querySelector('#fbdonedm').value.trim() }).then(function () {
        app.classList.remove('busy');
        toast('DM 받을 사람을 저장했습니다');
        return fbLoad();
      }, function (e) {
        app.classList.remove('busy');
        var el = document.getElementById('fbdonedm-err');
        if (el) el.textContent = e.message;
      });
    },
    fbmention: function (f) {
      app.classList.add('busy');
      api('feedback_mention', { id: f.querySelector('#fbmention').value.trim() }).then(function () {
        app.classList.remove('busy');
        toast('멘션 설정을 저장했습니다');
        return fbLoad();
      }, function (e) {
        app.classList.remove('busy');
        var el = document.getElementById('fbmention-err');
        if (el) el.textContent = e.message;
      });
    },
    fbhook: function (f) {
      app.classList.add('busy');
      api('feedback_hook', { url: f.querySelector('#fbhook').value }).then(function () {
        app.classList.remove('busy');
        toast('접수 알림 주소를 저장했습니다');
        return fbLoad();
      }, function (e) {
        app.classList.remove('busy');
        var el = document.getElementById('fbhook-err');
        if (el) el.textContent = e.message;
      });
    },
    fb: function () {
      fbSync();
      var f = S.fb.form;
      if (f.busy) return;
      if (!f.title.trim() || !f.body.trim()) { f.err = '제목과 내용을 적어 주세요'; render(); return; }
      f.busy = true; f.err = '';
      render();
      var me = mySignup();
      api('feedback_save', { id: f.id || undefined, title: f.title, body: f.body, images: f.images, owner: fbOwner(), author: me ? me.nick : (store.get('wb_name') || ''), link: siteUrl() + '#/inbox' }).then(function () {
        if (!S.fb) return;
        if (f.id) delete S.fb.imgs[f.id];
        S.fb.form = null; S.fb.tab = 'open';
        toast(f.id ? '수정했습니다' : '접수했습니다');
        render();
        return fbLoad();
      }, function (e) { f.busy = false; f.err = e.message; render(); });
    },
    login: function (f) {
      var pw = f.querySelector('#pw').value;
      app.classList.add('busy');
      api('login', { password: pw }).then(function (r) {
        app.classList.remove('busy');
        S.token = r.token;
        S.gateErr = route() === 'inbox' && r.role !== 'admin' ? '관리자 비밀번호가 아닙니다' : '';
        S.data = null;
        store.set('wb_token', r.token);
        enter();
      }, function (e) {
        app.classList.remove('busy');
        S.gateErr = e.message;
        render();
        var el = document.getElementById('pw');
        if (el) el.focus();
      });
    },
    lookup: function (f) {
      var name = f.querySelector('#name').value.trim();
      if (!name) return;
      S.su.pick = null;
      S.su.slots = {};
      lookup(name);
    },
    deadline: function (f) {
      var v = f.querySelector('#dl').value;
      var ms = Date.parse(v + ':00+09:00');
      if (isNaN(ms)) { toast('마감 시각을 확인해 주세요'); return; }
      S.deadlineOpen = false;
      run(api('set_meta', { deadline: new Date(ms).toISOString() }).then(refresh), '마감을 바꿨습니다').then(render, function () { /* 안내는 run에서 */ });
    },
    password: function (f) {
      var cur = f.querySelector('#pw-cur').value;
      var next = f.querySelector('#pw-next').value;
      var next2 = f.querySelector('#pw-next2').value;
      var err = document.getElementById('pw-err');
      var who = S.pwTarget === 'admin' ? '관리자' : '길드원';
      if (next !== next2) { err.textContent = '새 비밀번호 두 칸이 서로 다릅니다'; return; }
      if (next.length < 4) { err.textContent = '새 비밀번호는 4자 이상으로 정해 주세요'; return; }
      err.textContent = '';
      app.classList.add('busy');
      api('change_password', { target: S.pwTarget, current: cur, next: next }).then(function () {
        app.classList.remove('busy');
        f.reset();
        toast(who + ' 비밀번호를 바꿨습니다');
      }, function (e) {
        app.classList.remove('busy');
        err.textContent = e.message;
      });
    }
  };

  var changes = {
    'b-syn': function (el) {
      // 시너지는 여러 개 고를 수 있다
      bSync();
      var p = el.getAttribute('data-v').split('/');
      var r = S.builds.rows[+p[0]];
      if (!r) return;
      var list = (r.syn || []).filter(function (x) { return x !== p[1]; });
      if (el.checked) list.push(p[1]);
      r.syn = L.ORDER.filter(function (x) { return list.indexOf(x) >= 0; }).concat(list.filter(function (x) { return L.ORDER.indexOf(x) < 0; }));
      render();
    },
    'su-alt': function (el) {
      var alts = suAlts();
      S.su.alt = el.checked && alts.length ? alts[0].nick : null;
      render();
    },
    'sched-once': function (el) { S.sched.once = el.checked; },
    'fb-file': function (el) { fbSync(); fbAddFiles(el.files); },
    syn: function (el) {
      if (!confirm('직접 바꾼 배치가 사라집니다. 다시 편성할까요?')) { el.checked = !el.checked; return; }
      var r = compose(el.checked);
      toast(el.checked ? '시너지 보정 ' + r.moved + '건을 반영했습니다' : '전투력순으로만 편성했습니다');
    },
    meta: function () {
      var g = document.getElementById('gather').value.trim();
      S.data.week.gather = g;
      api('set_meta', { opener: '', gather: g }).then(function () { setSaveNote('저장됨'); }, function (e) { toast(e.message); });
    }
  };

  app.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]');
    if (el) {
      if (el.disabled) return;
      var fn = acts[el.getAttribute('data-act')];
      if (fn) { if (!el.classList.contains('overlay')) e.preventDefault(); fn(el.getAttribute('data-v'), el, e); }
      return;
    }
    // 편성 화면: 두 명을 차례로 누르면 교체, 한 명을 누른 뒤 파티·대기 칸을 누르면 이동
    if (!isAdmin() || route() !== 'parties' || !layNow()) return;
    var m = e.target.closest('.m[data-id]');
    if (m) {
      var id = m.getAttribute('data-id');
      if (!S.pick) { S.pick = id; render(); }
      else if (S.pick === id) { S.pick = null; render(); }
      else applyMove(L.swap(layNow(), S.pick, id));
      return;
    }
    if (!S.pick) return;
    var party = e.target.closest('[data-party]');
    if (party) { applyMove(L.toParty(layNow(), S.pick, +party.getAttribute('data-party'))); return; }
    if (e.target.closest('[data-wait]')) applyMove(L.toWait(layNow(), S.pick));
  });
  app.addEventListener('keydown', function (e) {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('.m[role="button"]')) { e.preventDefault(); e.target.click(); }
  });
  app.addEventListener('submit', function (e) {
    var f = e.target.closest('[data-form]');
    if (!f) return;
    e.preventDefault();
    var fn = forms[f.getAttribute('data-form')];
    if (fn) fn(f);
  });
  app.addEventListener('change', function (e) {
    var el = e.target.closest('[data-change]');
    if (!el) return;
    var fn = changes[el.getAttribute('data-change')];
    if (fn) fn(el);
  });

  // 끌어다 놓기 (관리자 편성 화면)
  function clearOver() {
    Array.prototype.forEach.call(app.querySelectorAll('.over'), function (x) { x.classList.remove('over'); });
  }
  app.addEventListener('dragstart', function (e) {
    var m = e.target.closest && e.target.closest('.m[draggable="true"]');
    if (!m || !isAdmin()) return;
    S.dragId = m.getAttribute('data-id');
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', S.dragId); } catch (err) { /* 일부 브라우저 */ }
    m.classList.add('dragging');
  });
  app.addEventListener('dragover', function (e) {
    if (!S.dragId) return;
    var box = e.target.closest('[data-party], [data-wait]');
    if (!box) return;
    // 사람 위에 올리면 그 사람과 맞바꾸고(그 칸만 표시), 빈 곳에 올리면 그 파티·대기로 옮긴다(자리가 없으면 놓을 수 없음)
    var m = e.target.closest('.m[data-id]');
    if (m && m.getAttribute('data-id') === S.dragId) { clearOver(); return; }
    var target = m || box;
    if (!m && box.hasAttribute('data-party') && box.querySelectorAll('.m[data-id]').length >= 4) { clearOver(); return; }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (!target.classList.contains('over')) { clearOver(); target.classList.add('over'); }
  });
  app.addEventListener('drop', function (e) {
    if (!S.dragId) return;
    var id = S.dragId;
    S.dragId = null;
    var box = e.target.closest('[data-party], [data-wait]');
    if (!box) { clearOver(); return; }
    e.preventDefault();
    var m = e.target.closest('.m[data-id]');
    var lay = layNow();
    var next = null;
    if (m && m.getAttribute('data-id') !== id) next = L.swap(lay, id, m.getAttribute('data-id'));
    else if (!m && box.hasAttribute('data-party')) next = L.toParty(lay, id, +box.getAttribute('data-party'));
    else if (!m) next = L.toWait(lay, id);
    applyMove(next);
  });
  app.addEventListener('dragend', function () {
    S.dragId = null;
    clearOver();
    Array.prototype.forEach.call(app.querySelectorAll('.dragging'), function (x) { x.classList.remove('dragging'); });
  });

  // 불편사항 접수: 캡쳐 붙여넣기·끌어다 놓기
  document.addEventListener('paste', function (e) {
    if (!S.fb || !S.fb.form || !e.clipboardData) return;
    var files = Array.prototype.map.call(e.clipboardData.items || [], function (it) { return it.kind === 'file' ? it.getAsFile() : null; }).filter(Boolean);
    if (!files.length) return;
    e.preventDefault();
    fbSync();
    fbAddFiles(files);
  });
  document.addEventListener('dragover', function (e) {
    if (S.fb && S.fb.form && e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0) e.preventDefault();
  });
  document.addEventListener('drop', function (e) {
    if (!S.fb || !S.fb.form || !e.dataTransfer || !e.dataTransfer.files || !e.dataTransfer.files.length) return;
    e.preventDefault();
    fbSync();
    fbAddFiles(e.dataTransfer.files);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && (S.sched || S.builds || (S.fb && !S.fb.page))) acts['modal-close'](null, { classList: { contains: function () { return false; } } });
  });
  window.addEventListener('hashchange', enter);
  enter();
})();
