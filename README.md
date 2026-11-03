# Hold'em Lab

텍사스 홀덤. 컴퓨터 AI(쉬움·보통·어려움)와 1대1로 대전하거나, 온라인 방에서 친구들과 2~10명이 대전하고, 경기 후 AI 코치가 내 결정을 체스 복기처럼 평가합니다.

- 족보 판별(비트마스크), 실시간 승률(몬테카를로·완전 탐색, Web Worker)
- 승률·팟 오즈·기대값 기반 AI, 디버그 패널
- 기록 저장(IndexedDB), 통계·169 히트맵·기간 집계, 리플레이
- AI 코치: 결정별 판정(💎 탁월 ~ ?? 블런더)·정확도·약점 리포트·안내 복기
- 온라인 2~10명: 서버가 덱을 쥐고 각자 자기 카드만 받음, 사이드 팟, 차례 시간 30초
- 공개 방 목록(실시간), 숫자 4자리 비밀번호 방, 게임 중에 들어오면 관전 후 다음 게임 참가
- 재접속(60초 안에 같은 자리로), 행동 예약, 채팅·반응 이모지, 진 패 자동 숨김·카드 보여주기, 빈자리 AI 봇
- 계정(선택)·서버 전적·다인원 Elo 랭킹·업적 11종, 핸드 공유 링크 — 서버 데이터는 `data/holdem.db`(SQLite, `DATA_FILE`로 변경)
- 대전 전에 실시간 승률·AI 코치 켜기/끄기 (온라인은 방장이 방 전체에 적용)

설계 문서: [docs/architecture.md](docs/architecture.md), [docs/design-decisions.md](docs/design-decisions.md)

## 로컬 실행

```bash
npm install
npm run dev        # 화면 http://localhost:5199 + 온라인 서버 5200
npm test           # 테스트
```

## 이 PC로 외부 공개 (Cloudflare 터널, 계정 불필요)

```bash
npm run share
```

빌드 → 서버(5300) → Cloudflare 빠른 터널 순서로 실행하고 `https://xxxx.trycloudflare.com` 주소를 출력합니다. 그 주소를 공유하면 누구나 접속할 수 있고 온라인 대전도 됩니다. PC가 켜져 있고 이 창이 열려 있는 동안만 접속되며, 다시 실행하면 주소가 바뀝니다. [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) 설치가 필요합니다.

## 배포 (Render, 무료)

Node 서버 하나가 화면(`dist`)과 온라인 대전(WebSocket)을 함께 처리합니다. 정적 호스팅(GitHub Pages 등)에서는 컴퓨터 대전만 되고 온라인 대전은 안 됩니다.

1. 이 폴더를 GitHub 저장소로 올립니다.
2. https://render.com 에 GitHub 계정으로 로그인 → **New → Blueprint** → 저장소 선택 → **Apply**.
   `render.yaml`대로 `npm ci && npm run build` 후 `npm start`가 실행됩니다.
3. 몇 분 뒤 `https://holdem-lab-xxxx.onrender.com` 주소가 생깁니다.

무료 플랜은 15분간 접속이 없으면 잠들고, 다음 접속 때 30초쯤 걸려 깨어납니다. 진행 중이던 온라인 방은 그때 사라집니다(기록은 각자 브라우저에 남음).

다른 호스트(Fly.io, Railway, 자체 서버)에는 `Dockerfile`을 쓰면 됩니다. 포트는 환경 변수 `PORT`.

```bash
npm run build && npm start   # 운영 모드를 로컬에서 확인: http://localhost:5200
```
