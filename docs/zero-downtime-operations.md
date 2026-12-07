# 무중단 배포 운영

2026-12-03. 구현 범위: **게임 워커를 교체할 때 기존 방과 WebSocket을 유지하고 새 방만 새 버전에 배정**한다. 실제 홀덤 통합 시험을 통과했다. 핸드 도중 상태 이전, 게이트웨이 자체 무중단 교체, 장애 시 영속 명령 재생은 아직 제공하지 않는다.

## 이번 적용 상태

- 기존 5300 서버와 터널이 작업 중 외부에서 종료된 것을 확인했다. 이 작업에서는 두 기존 프로세스를 종료하지 않았다. 저장 방 0개를 확인하고 오프라인 이전을 진행했다.
- 5300에 게이트웨이를 실행하고 `gateway-live-r3-20261203`을 활성화했다. R2 → R3 교체 및 빈 R2 워커 종료 중 게이트웨이 PID는 유지되었다. `/readyz` 정상.
- 계정 6개·세션 6개·전적 행 6개·업적 19개를 SQLite backup으로 이전하고 행 수/무결성을 확인했다. 원본 DB와 별도 5301 서버는 유지했다.
- 새 Cloudflare 프로세스 실행은 도구의 자동 승인 검토가 `blocked by policy`로 거절했다. 구체적 사유는 제공되지 않았다. 다른 실행 경로로 재시도하지 않았으며 외부 공개 재연결은 아직 완료되지 않았다. 기존 Quick Tunnel 주소를 재사용할 수 있다고 가정하지 않는다.
- 사용자가 PowerShell에서 직접 `& 'C:\Program Files (x86)\cloudflared\cloudflared.exe' tunnel --no-autoupdate --url http://127.0.0.1:5300`을 실행하면 새 공개 주소를 확인할 수 있다. 이 명령은 서버를 재시작하지 않는다.

## 구조와 데이터

- 공개 진입점: `scripts/gateway.ts`. HTTP/계정 API/공개 WebSocket/전체 로비를 유지한다.
- 게임 실행: 버전별 `releases/<id>/server/index.ts` 자식 프로세스. 방이 생성된 워커가 그 방의 참가·관전·재접속을 계속 맡는다.
- 배포 시 준비 완료와 프로토콜·체크섬을 확인한 뒤 새 방 배정만 바꾼다. 진행 중인 방에 새 엔진을 끼워 넣지 않는다. **같은 방에서 다음 게임을 시작해도 그 방은 이전 버전에 남는다.** 최신 버전으로 플레이하려면 방에서 나와 새 방을 만든다. 이때 브라우저 WebSocket은 유지된다.
- 빈 워커만 명시적으로 퇴역시킬 수 있다. 방·접속·진행 중 입장 요청이 남아 있으면 퇴역 요청을 거부한다. 롤백도 새 방 배정만 바꾸고 기존 방을 죽이지 않는다.
- 빌드는 운영 `dist`를 수정하지 않는다. HTML의 `/releases/<id>/...` 경로와 이전 자산을 계속 보존한다. 삭제된 JS 요청에는 HTML 대신 404를 반환한다.
- 기본 운영 저장소는 `data/gateway-live/`: 계정·전적 `holdem.db`, 워커별 `workers/<workerId>/rooms.json`, 담당 워커 `gateway-state.json`, 관리 접속 `control.json`. 기존 `data/holdem.db`와 `data/rooms.json`은 최초 이전 뒤에도 보존한다. 테스트 5302는 `data/gateway/`를 사용하며 운영 데이터와 별개다.
- 각 워커는 같은 **로컬** SQLite DB를 사용한다. WAL + busy timeout, 레이팅 갱신 트랜잭션을 사용한다. 방 저장 파일은 워커별로 분리한다. 네트워크 공유 디스크나 여러 호스트 구성은 지원 범위가 아니다.
- 워커 포트는 loopback + 임의 포트 + 내부 키로 보호한다. 원래 IP를 검증된 게이트웨이가 전달한다. 공개 입구에서 IP당 30연결, 메시지 4KB·초당 20개, 대기 큐·출력 버퍼 제한을 유지한다.
- 관리 HTTP는 별도의 loopback 포트이며 토큰이 필수다. 공개 서버는 관리 요청을 전달하지 않는다. `control.json`은 비밀을 포함하므로 외부로 공유하지 않는다.

## 최초 시작

이미 구 서버가 실행 중이면 멈추거나 데이터 파일을 덮어쓰지 않는다. 최초 도입은 구 서버가 종료되고 저장 방이 0개일 때 수행한다. 방이 남아 있으면 기존 방식으로 복구해 이용을 마친 뒤 전환한다.

```powershell
npm run release -- release-20261203-01
# 기존 서버가 꺼지고 방이 비었을 때만, 한 번 실행. 원본은 보존한다.
node scripts/import-legacy.mjs --source=data --target=data/gateway-live --legacy-port=5300
npm run gateway -- --port=5300 --data=data/gateway-live --release=release-20261203-01
```

이후 프로세스 재기동은 저장된 워커 목록을 사용하므로 `--release`를 생략해도 된다. **게이트웨이 재기동은 무중단 배포 명령이 아니다.** 소켓이 끊기며 기존의 스냅샷/재접속 복구 절차가 적용된다. 같은 저장소에 게이트웨이 두 개를 띄우지 못하도록 프로세스 잠금을 사용한다.

Cloudflare는 게이트웨이의 5300을 향해 별도로 유지한다. 워커 배포 명령은 터널을 시작하거나 종료하지 않는다. Quick Tunnel을 다시 생성하면 주소가 바뀌므로, 기존 터널이 살아 있을 때는 그대로 둔다.

## 이후 게임 코드 업데이트

```powershell
npm test
npm run release -- release-20261203-02
npm run deploy -- deploy release-20261203-02 --data=data/gateway-live
npm run deploy -- status --data=data/gateway-live
```

`active`가 새 워커를 가리키고 이전 워커가 `draining: true`이면 새 방 배정 전환이 끝났다. 기존 게임은 계속 이전 워커에서 진행된다. 로비에는 두 버전의 방이 함께 표시된다. 이 명령에 재빌드/새로고침/Cloudflare 재실행을 추가하지 않는다.

```powershell
# status에서 rooms=[], connections=0, pending=0인 이전 워커만 종료 가능
npm run deploy -- retire <이전-worker-id> --data=data/gateway-live
# 롤백: 살아 있는 이전 워커로 새 방 배정만 돌림
npm run deploy -- activate <이전-worker-id> --data=data/gateway-live
```

릴리스 디렉터리는 수정하지 말고 새 ID로 빌드한다. 사용 중인 이전 자산을 임의로 삭제하지 않는다. 워커는 최대 8개로 제한하므로 빈 이전 워커를 정리한다. 배포 실패·준비 시간 초과·잘못된 릴리스는 현재 워커의 새 방 배정을 유지한다. 방을 보유한 실패 워커의 강제 삭제는 자동화하지 않았다.

의존성은 현재 프로젝트의 `node_modules`를 공유한다. 따라서 package-lock 변경을 동반한 무중단 배포는 거부한다. npm install, 게이트웨이 코드 교체, DB의 호환되지 않는 스키마 변경은 별도의 유지보수 작업이다. 프로토콜 1과 기존 클라이언트 호환성을 유지하는 게임 워커 변경에 이 경로를 사용한다.

## 검증

```powershell
npm run release -- test-a
npm run release -- test-b
npm run test:deploy -- test-a test-b
```

실제 Room/봇/별도 워커 프로세스/HTTP/WebSocket을 사용하되 임시 데이터와 OS 할당 포트만 사용한다. 검증 항목: A 게임 중 B 배포, 배포 중 베팅 행동 1회 반영, 기존 방 담당 유지, 전체 로비, 가득 찬 방 관전과 숨김 카드, 재접속, 실패한 타 워커 입장 후 기존 방 유지, 같은 연결의 방 이동, 롤백, 방을 보유한 워커 종료 거부, 빈 워커 실제 종료, 구 자산 유지, 계정 공유, 6/10인 봇 게임. 외부 Cloudflare 장애를 시험한 것은 아니다.

검증 결과: 공개 클라이언트의 예상치 못한 close 0회. 전체 단위 테스트 277개, 타입 검사 통과. 기존의 저장은 스냅샷 방식이므로 장애 직전 명령까지 영속적으로 exactly-once 보장한다는 의미는 아니다.
