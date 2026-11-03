# Hold'em Lab

1대1 텍사스 홀덤. 컴퓨터 AI(쉬움·보통·어려움)와 대전하거나, 온라인에서 친구와 1대1로 대전하고, 경기 후 AI 코치가 내 결정을 체스 복기처럼 평가합니다.

- 족보 판별(비트마스크), 실시간 승률(몬테카를로·완전 탐색, Web Worker)
- 승률·팟 오즈·기대값 기반 AI, 디버그 패널
- 기록 저장(IndexedDB), 통계·169 히트맵·기간 집계, 리플레이
- AI 코치: 결정별 판정(💎 탁월 ~ ?? 블런더)·정확도·약점 리포트·안내 복기
- 온라인 1대1: 서버가 덱을 쥐고 각자 자기 카드만 받음

설계 문서: [docs/architecture.md](docs/architecture.md), [docs/design-decisions.md](docs/design-decisions.md)

## 로컬 실행

```bash
npm install
npm run dev        # 화면 http://localhost:5199 + 온라인 서버 5200
npm test           # 테스트
```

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
