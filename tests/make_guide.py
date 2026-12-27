# 사용법 페이지 만들기: 로컬 서버(tests/devserver.mjs)의 실제 화면을 예시 자료로 찍고,
# 번호 표시 위치를 화면 요소에서 직접 계산해 guide.html을 만든다.
# 화면이 바뀌면 다시 돌리면 된다:  sh tests/run_guide.sh
import os, re, sys
from PIL import Image
from playwright.sync_api import sync_playwright

BASE = 'http://localhost:4173'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'guide')
ADMIN, MEMBER = 'local-admin-test', 'local-member-test'
shots = {}

def shot(page, name, pins=(), clip=None, pad=14):
    """clip: 함께 담을 요소들(선택자 목록), 'content'(본문 내용만) 또는 None(전체).
    pins: 번호를 붙일 요소 선택자 목록. (선택자, 가로, 세로)로 주면 그만큼 옮겨 붙인다."""
    page.evaluate('window.scrollTo(0, 0)')
    page.wait_for_timeout(250)
    size = page.evaluate('[document.documentElement.clientWidth, document.documentElement.scrollHeight]')
    if clip is None:
        box = {'x': 0, 'y': 0, 'width': size[0], 'height': size[1]}
    elif isinstance(clip, dict):
        box = clip
    else:
        if clip == 'content':
            bs = [page.locator('main > *').nth(i).bounding_box() for i in range(page.locator('main > *').count())]
            pad = 22
        else:
            bs = [page.locator(s).first.bounding_box() for s in clip]
        x0 = max(0, min(b['x'] for b in bs) - pad); y0 = max(0, min(b['y'] for b in bs) - pad)
        x1 = min(size[0], max(b['x'] + b['width'] for b in bs) + pad); y1 = min(size[1], max(b['y'] + b['height'] for b in bs) + pad)
        box = {'x': x0, 'y': y0, 'width': x1 - x0, 'height': y1 - y0}
    marks = []
    for i, pin in enumerate(pins, 1):
        sel, dx, dy = (pin, 0, 0) if isinstance(pin, str) else pin
        b = page.locator(sel).first.bounding_box()
        if not b:
            sys.exit(f'{name}: 번호 {i}의 요소를 찾지 못함 ({sel})')
        marks.append((i, round((b['x'] + dx - box['x']) / box['width'] * 100, 2), round((b['y'] + dy - box['y']) / box['height'] * 100, 2)))
    png = os.path.join(OUT, name + '.png')
    page.screenshot(path=png, full_page=True, clip=box)
    im = Image.open(png).convert('RGB')
    im.save(os.path.join(OUT, name + '.webp'), 'WEBP', quality=88, method=6)
    os.remove(png)
    shots[name] = {'w': round(box['width']), 'h': round(box['height']), 'pins': marks}
    print(f"  {name}: {im.size[0]}x{im.size[1]} · 번호 {len(marks)}개")

with sync_playwright() as pw:
    b = pw.chromium.launch()
    def new_page(w, h, scale):
        p = b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=scale).new_page()
        p.on('dialog', lambda d: d.accept())
        return p
    def quiet(p):  # 알림 띠는 캡처에서 뺀다
        p.add_style_tag(content='#toast{display:none!important}')
    def login(p, pw_):
        p.goto(BASE + '/')
        quiet(p)
        p.fill('#pw', pw_)
        p.click('text=입장')
        p.wait_for_selector('.menu')

    # ----- 길드원 (휴대폰 크기) -----
    m = new_page(390, 844, 2)
    m.goto(BASE + '/'); quiet(m)
    shot(m, 'gate', ['#pw', 'form button.primary'], clip='content')
    login(m, MEMBER)
    m.click('text=참가 신청'); m.wait_for_selector('#name')
    m.fill('#name', '내본캐소서'); m.click('text=불러오기'); m.wait_for_selector('.char')
    m.check('[data-change="su-alt"]')
    for k in ['2027-01-01/20', '2027-01-01/21', '2027-01-01/22']:
        m.click(f'[data-act="su-slot"][data-v="{k}"]')
    m.click('[data-act="su-day"][data-v="1"]'); m.click('[data-act="su-slot"][data-v="2027-01-03/21"]')
    m.click('[data-act="su-day"][data-v="0"]')
    shot(m, 'signup', ['form[data-form="lookup"] .row', '.char.on', '.char[disabled]', '.check', '.tabs', '.hours', '[data-act="su-submit"]'])
    m.click('[data-act="su-submit"]'); m.wait_for_selector('.summary')
    shot(m, 'signup-done', ['.card', '[data-act="su-edit"]'], clip='content')
    m.click('text=처음으로'); m.wait_for_selector('.menu'); m.wait_for_timeout(400)
    shot(m, 'home-member', ['.card', '.menu a:nth-child(1)', '.menu a:nth-child(2)'], clip='content')

    # ----- 관리자 (PC 크기) -----
    a = new_page(1440, 900, 1.25)
    login(a, ADMIN)
    shot(a, 'home-admin', ['.menu a:nth-child(1)', '.menu a:nth-child(2)', '.menu a:nth-child(3)', '.menu a:nth-child(4)', '.menu a:nth-child(5)'], clip='content')
    a.goto(BASE + '/#/discord'); a.wait_for_selector('#hook')
    a.fill('#hook', 'https://discord.com/api/webhooks/123456789/test-TOKEN_value'); a.click('form[data-form="discord"] button')
    a.wait_for_function("document.getElementById('hook-state').textContent.includes('등록됨')")
    shot(a, 'discord', ['#hook', 'form[data-form="discord"] button', '#hook-state', '[data-act="discord-test"]', '[data-act="discord-clear"]'], clip='content')
    a.goto(BASE + '/'); a.wait_for_selector('.menu')
    a.click('text=시간 확정'); a.wait_for_selector('.heat')
    a.click('[data-act="slot-sel"][data-v="2027-01-01/21"]')
    shot(a, 'slots', ['[data-act="deadline-open"]', '[data-act="discord-notice"]', ('.heat-row:nth-child(2) .heat-day label', -6, 16), '.cell.best', '.side .tiles', '[data-act="confirm"]', '.main.card .between .btn', '.t thead th:nth-child(7)', '.t tbody tr:first-child .x'])
    a.click('text=이 시간으로 확정'); a.wait_for_selector('text=파티 편성으로')
    a.click('text=파티 편성으로'); a.wait_for_selector('.party')
    a.wait_for_function("document.getElementById('saved').textContent === '저장됨'")
    a.fill('#opener', '노래하는고래'); a.fill('#gather', '20:50까지 길드 채팅 집결'); a.locator('#gather').press('Tab'); a.wait_for_timeout(400)
    a.reload(); quiet(a); a.wait_for_selector('.party')
    shot(a, 'parties', ['label:has([data-change="syn"])', '[data-act="recompose"]', '[data-act="add-party"]', '[data-act="refresh-power"]', '[data-act="copy"]', '[data-act="discord-layout"]', '[data-act="publish"]', '#opener', '.party', ('.party .syn', -8, 14), '.waitbox'])
    a.locator('.m:has-text("내본캐소서")').click(); a.wait_for_selector('[data-act="conv"]')
    row_bottom = a.locator('.party').nth(4).bounding_box()
    shot(a, 'parties-pick', ['.m.pick', '[data-act="conv"]', '[data-act="to-wait"]', '.party >> nth=1'], clip={'x': 0, 'y': 0, 'width': 1440, 'height': row_bottom['y'] + row_bottom['height'] + 20})
    a.click('[data-act="unpick"]')
    a.click('text=전투력 다시 조회'); a.wait_for_selector('.power')
    shot(a, 'power', ['[data-act="refresh-power"]', '.power .names', '[data-act="recompose"]'], clip=['.page > .card', '.power'], pad=20)
    a.click('[data-act="power-close"]')
    a.click('text=길드원에게 공개'); a.wait_for_selector('text=공개 중 · 내리기')
    a.goto(BASE + '/#/password'); a.wait_for_selector('#pw-cur')
    shot(a, 'password', ['.tabs', '#pw-cur', '#pw-next', '#pw-submit'], clip='content')

    # ----- 길드원: 공개된 편성표 -----
    m.goto(BASE + '/#/parties'); m.wait_for_selector('.party')
    second = m.locator('.party').nth(1).bounding_box()
    shot(m, 'parties-member', ['.meta', 'main > p.note', '.party.mine', '.m.me', '.party.mine .syn'], clip={'x': 0, 'y': 0, 'width': 390, 'height': second['y'] + 150})
    b.close()

# ----- guide.html 조립 -----
src = open(os.path.join(ROOT, 'tests', 'guide.src.html'), encoding='utf8').read()
def figure(mm):
    name, alt = mm.group(1), mm.group(2)
    s = shots.get(name)
    if not s:
        sys.exit('찍지 않은 화면: ' + name)
    pins = ''.join(f'<span class="pin" style="left:{x}%;top:{y}%">{n}</span>' for n, x, y in s['pins'])
    return (f'<a class="shot" href="guide/{name}.webp" target="_blank" rel="noopener" style="max-width:{s["w"]}px">'
            f'<img src="guide/{name}.webp" alt="{alt}" width="{s["w"]}" height="{s["h"]}" loading="lazy">{pins}</a>')
html, n = re.subn(r'<!--shot:([a-z-]+)\|([^>]*?)-->', figure, src)
missing = set(shots) - set(re.findall(r'<!--shot:([a-z-]+)\|', src))
if missing:
    sys.exit('사용법에 넣지 않은 화면: ' + ', '.join(sorted(missing)))
open(os.path.join(ROOT, 'guide.html'), 'w', encoding='utf8').write(html)
print(f'guide.html 완성 · 화면 {n}개')
