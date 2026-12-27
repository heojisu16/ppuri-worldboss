# 뿌리 · 거목 월드 보스

로스트아크 길드 월드 보스 참가 신청과 파티 편성 사이트.

- 사이트: https://mytracker-nu.vercel.app/worldboss/ (mytracker 저장소의 worldboss 폴더에 같은 파일을 올려야 반영됨)
- 사용법: https://mytracker-nu.vercel.app/worldboss/guide.html

## 구성

| 파일 | 역할 |
| --- | --- |
| `index.html` `style.css` `app.js` | 사이트 화면 (입장 · 신청 · 시간 확정 · 파티 편성 · 비밀번호 변경) |
| `guide.html` `guide/` | 사용법 (실제 화면 예시 + 번호 설명). `sh tests/run_guide.sh`로 다시 만든다 |
| `logic.js` | 파티 편성 규칙 (뿌리 우선, 서포터 1명씩, 전투력순 몰아주기, 시너지 보정) |
| `supabase/functions/wb/index.ts` | 서버 기능. 비밀번호 확인, 로스트아크 조회, 저장을 모두 여기서 처리 |
| `tests/` | 검증 (서버 기능 · 편성 규칙 · 화면) |

사이트는 정적 파일이라 GitHub Pages에 그대로 올리면 된다. 자료는 Supabase의 `wb_`로 시작하는 표에 저장되고, 표에는 서버 기능만 접근한다.

## Supabase에 등록해 둔 값 (Edge Functions → Secrets)

- `LOSTARK_API_KEY` 로스트아크 API 키
- `ADMIN_PASSWORD` 처음 관리자 비밀번호
- `MEMBER_PASSWORD` 처음 길드원 비밀번호
- `DISCORD_WEBHOOK_URL` (선택) 디스코드 웹후크 주소. 보통은 넣지 않고 사이트의 관리자 메뉴 "디스코드 설정"에서 등록한다. 사이트에서 등록한 값이 먼저 쓰인다

비밀번호를 사이트의 "비밀번호 변경"에서 바꾸면 그 뒤로는 바꾼 값이 쓰인다. 값 자체는 저장하지 않고 되돌릴 수 없는 형태로만 보관한다.

## 주간 흐름

1. 수요일 06:00 초기화 뒤 금 · 일 · 화 월드 보스가 그 주 대상
2. 길드원이 가능한 시간을 여러 개 골라 신청 (기본 마감 목요일 23:59)
3. 관리자가 시간을 확정하면 자동 편성 → 끌어다 놓기로 손보고 길드원에게 공개
4. 확정한 시간이 3시간 지나면 다음 주 신청으로 넘어감

## 고친 뒤 올릴 때

`index.html`에서 `style.css` · `logic.js` · `app.js` 뒤의 `?v=` 값을 새 값으로 바꾼다. 그래야 방문자가 일반 새로 고침만 해도 새 파일을 받는다.

## 검증 실행

```
node --experimental-strip-types tests/api.test.mjs   # 서버 기능
node tests/logic.test.cjs                             # 편성 규칙
sh tests/run_ui.sh                                    # 화면 (Playwright 필요)
sh tests/run_guide.sh                                 # 사용법 페이지 다시 만들기
```
