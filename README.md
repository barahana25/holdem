# Hold'em

텍사스 홀덤. 컴퓨터 AI(쉬움·보통·어려움)와 1대1로 대전하거나, 온라인 방에서 친구들과 2~10명이 대전하고, 경기 후 AI 코치가 내 결정을 체스 복기처럼 평가합니다.

- 족보 판별(비트마스크, 초당 약 800만 회), 실시간 승률(몬테카를로 + 완전 탐색, Web Worker, 오차는 벤치마크로 검증)
- 승률·기대값 기반 AI 3단계 + **최강**(이 PC에서 MCCFR로 학습한 헤즈업 전략표, 어려움 상대 승률 58.8%), 판단 근거 패널(켜면 AI 패 공개)
- 기록 저장(IndexedDB), 통계·169 히트맵·일/주/월 집계, 리플레이
- AI 코치: 결정별 판정(탁월 ~ 블런더)·정확도·약점 리포트·안내 복기
- 온라인 2~10명: 서버가 덱을 쥐고 각자 자기 카드만 받음, 사이드 팟, 토너먼트(한 명이 남을 때까지)
- 공개 방 목록, 숫자 4자리 비밀번호 방, 관전, 재접속(60초), 서버 재시작 복구, 채팅·말풍선·칩 선물, AI 봇
- 계정(선택)·전적·다인원 Elo 랭킹·업적, 핸드 공유 링크
- 게임다운 화면: 테이블 중심 레이아웃(보조 패널은 여닫는 서랍), SVG 아바타·차례 시간 고리, 승리·올인 연출, 빠른 참가 로비, 배경 음악(선택)

설계 문서: [docs/architecture.md](docs/architecture.md), [docs/design-decisions.md](docs/design-decisions.md) · 결과보고서·발표자료: 이 폴더의 `레벨 3_결과보고서_*`, `발표자료_*` (원고 `docs/report/`, hwp·pdf는 `보고서_hwp_pdf_만들기.bat`)

## 실행

Node.js 22.13 이상이 필요합니다(서버 DB가 내장 `node:sqlite`를 씁니다).

```bash
git clone https://github.com/barahana25/holdem.git
cd holdem
npm install
npm run dev        # 화면 http://localhost:5199 + 온라인 서버 5200
npm test           # 테스트
npm run bench      # 벤치마크 → results/*.csv
npx tsx scripts/arena.ts 2000 master   # 최강 vs 어려움·보통 → results/arena-master.csv
```

## 외부 공개 (Cloudflare 빠른 터널)

```bash
npm run share
```

Windows에서는 `홀덤서버_켜기.bat`을 더블클릭해도 됩니다(처음이면 `npm install`부터).

빌드 → 서버(5300, `dist` 정적 파일 + WebSocket 한 프로세스) → Cloudflare 빠른 터널 순서로 실행하고 `https://xxxx.trycloudflare.com` 주소를 출력합니다. 주소는 실행할 때마다 바뀌며 `data/share-url.txt`에도 남습니다. PC가 켜져 있는 동안 누구나 접속해 온라인 대전까지 할 수 있습니다. [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) 설치가 필요합니다(Windows: `winget install --id Cloudflare.cloudflared`). 없거나 Node가 낮으면 시작 전에 알려 주고 멈춥니다. 공개 모드의 서버는 127.0.0.1에만 열려 터널로만 들어옵니다.

서버 데이터는 `data/holdem.db`(SQLite, 계정·전적)와 `data/rooms.json`(진행 중인 방 — 서버를 다시 띄우면 게임이 이어집니다). 운영 모드만 로컬에서 확인하려면 `npm run build && npm start` (http://localhost:5200).

## 보안·공정성 Q&A

| 질문 | 답 (근거) |
|---|---|
| AI가 내 패를 보고 치나? | 아니다. AI가 받는 것은 자기 시점(자기 카드 2장·보드·스택·행동 기록)뿐이다(`toPlayerView`·`toMultiView`, AI 정보 은닉 테스트). 판단 근거를 켜면 AI 패가 공개되므로 그 패로 계산한 승률인지 직접 확인할 수 있다. |
| 온라인에서 남의 패를 훔쳐볼 수 있나? | 덱과 시드는 서버에만 있고 각자 자기 카드만 받는다. 어떤 메시지에도 시드가 없음을 테스트로 확인한다(D-049). |
| 컴퓨터 대전은 개발자 도구로 AI 패가 보이지 않나? | 보인다. 혼자 하는 연습 모드라 덱이 브라우저에 있다. 서버 랭킹·전적에는 들어가지 않고, 어차피 판단 근거 토글로 공개되는 정보다. |
| 셔플은 공정한가? | 시드는 OS 암호 난수 128비트, 덱은 sfc32 + Fisher–Yates. 52장이 첫 장에 나오는 빈도를 카이제곱으로 검정하는 테스트가 있다(`tests/engine/cards.test.ts`). |
| 승률 숫자는 믿을 만한가? | 몬테카를로를 완전 탐색(참값)과 대조했다. 기본 20만 회의 평균 오차 0.1%p 미만(`results/mc_error.csv`). |
| 부계정으로 랭킹을 올릴 수 있나? | 같은 계정은 한 방에 한 자리만 앉을 수 있고, 칩 선물이 오간 게임은 랭킹에 넣지 않는다(D-052). |
| 공개 서버를 공격하면? | 메시지 4KB·초당 20개, IP당 동시 연결 30개, 방 300개, 로그인 IP당 분당 10회, 입력 검증, 비밀번호 scrypt + 솔트, 화면은 React가 이스케이프. 숨김 경로(`.`·`@`로 시작)는 주지 않는다. |
| 비밀번호 방을 무차별 대입하면? | 틀린 IP만 1분에 5번까지 — 4자리를 IP 하나로 다 시도하려면 약 33시간. 남이 일부러 틀려도 친구는 막히지 않는다(D-052). |
| 한 사람이 안 하면 멈추나? | 차례 시간이 지나면 체크(가능하면) 또는 폴드. 끊긴 사람은 60초 동안 자리를 지킨다. |
| 최강 AI가 있는데 코치는 왜 어려움 기준인가? | 코치는 이유를 설명해야 한다. 계산형 모델은 이길 확률·필요한 확률·예상 손익을 내지만, 학습한 전략표는 행동별 확률만 낸다. |
| 코치 판정이 정답인가? | 어려움 AI와 같은 1단계 기대값 모델의 판단이다. GTO 솔버와 대조하지는 않았고, 모델이 모르는 상황(깊은 스택 올인 등)은 손실 대신 "주의"로 표시한다. |

## 외부 자원

- 효과음: Kenney Casino Audio (CC0) — `public/sfx/LICENSE-kenney-casino-audio.txt`
- 행동 음성: 오픈소스 TTS Piper로 만든 클립, 목소리 데이터셋 CC0·공개 도메인 — `public/voice/LICENSE.txt`
- 숫자 글꼴: Russo One (Google Fonts, SIL OFL 1.1) — `public/fonts/OFL-RussoOne.txt`, `public/fonts/README.txt`
- 배경 음악: "Coffee House Bump" by OatCog (OpenGameArt, CC0) — `public/music/LICENSE.txt`
- 카드·칩·아바타·로고·UI는 전부 SVG·CSS로 직접 그렸습니다.
