# Hold'em Lab

텍사스 홀덤. 컴퓨터 AI(쉬움·보통·어려움)와 1대1로 대전하거나, 온라인 방에서 친구들과 2~10명이 대전하고, 경기 후 AI 코치가 내 결정을 체스 복기처럼 평가합니다.

- 족보 판별(비트마스크, 초당 약 800만 회), 실시간 승률(몬테카를로 + 완전 탐색, Web Worker, 95% 신뢰구간)
- 승률·팟 오즈·기대값 기반 AI 3단계, 판단 근거 패널
- 기록 저장(IndexedDB), 통계·169 히트맵·일/주/월 집계, 리플레이
- AI 코치: 결정별 판정(탁월 ~ 블런더)·정확도·약점 리포트·안내 복기
- 온라인 2~10명: 서버가 덱을 쥐고 각자 자기 카드만 받음, 사이드 팟, 런잇 트와이스, 토너먼트/캐시(리바이)
- 공개 방 목록, 숫자 4자리 비밀번호 방, 관전, 재접속(60초), 서버 재시작 복구, 채팅·말풍선·칩 선물, AI 봇
- 계정(선택)·전적·다인원 Elo 랭킹·업적, 핸드 공유 링크

설계 문서: [docs/architecture.md](docs/architecture.md), [docs/design-decisions.md](docs/design-decisions.md)

## 실행

```bash
npm install
npm run dev        # 화면 http://localhost:5199 + 온라인 서버 5200
npm test           # 테스트
npm run bench      # 벤치마크 → results/*.csv
```

## 외부 공개 (Cloudflare 빠른 터널)

```bash
npm run share
```

Windows에서는 `홀덤서버_켜기.bat`을 더블클릭해도 됩니다(처음이면 `npm install`부터).

빌드 → 서버(5300, `dist` 정적 파일 + WebSocket 한 프로세스) → Cloudflare 빠른 터널 순서로 실행하고 `https://xxxx.trycloudflare.com` 주소를 출력합니다. 주소는 실행할 때마다 바뀌며 `data/share-url.txt`에도 남습니다. PC가 켜져 있는 동안 누구나 접속해 온라인 대전까지 할 수 있습니다. [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) 설치가 필요합니다.

서버 데이터는 `data/holdem.db`(SQLite, 계정·전적)와 `data/rooms.json`(진행 중인 방 — 서버를 다시 띄우면 게임이 이어집니다). 운영 모드만 로컬에서 확인하려면 `npm run build && npm start` (http://localhost:5200).

## 외부 자원

- 효과음: Kenney Casino Audio (CC0) — `public/sfx/LICENSE-kenney-casino-audio.txt`
- 행동 음성: 오픈소스 TTS Piper로 만든 클립, 목소리 데이터셋 CC0·공개 도메인 — `public/voice/LICENSE.txt`
- 카드·칩·UI는 전부 SVG·CSS로 직접 그렸습니다.
