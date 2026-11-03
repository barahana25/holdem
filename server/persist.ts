import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { RoomSnapshot } from './room';

// 방 상태 저장·복구 (D-044): 서버를 다시 띄워도 진행 중인 게임이 이어지도록, 바뀔 때마다 모든 방을 JSON 파일에 적는다.
// 쓰기는 150ms로 모아서(연속 이벤트) 임시 파일에 쓴 뒤 이름을 바꾼다 — 쓰는 도중 꺼져도 반쪽짜리 파일이 남지 않는다.

const DEBOUNCE_MS = 150;

export class RoomPersistence {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private dirty = false;

  constructor(
    readonly file: string,
    private readonly collect: () => RoomSnapshot[],
  ) {}

  /** 저장된 방 목록. 파일이 없거나 깨졌으면 빈 배열 */
  load(): RoomSnapshot[] {
    if (!existsSync(this.file)) return [];
    try {
      const data = JSON.parse(readFileSync(this.file, 'utf8')) as { v: number; rooms: RoomSnapshot[] };
      return Array.isArray(data.rooms) ? data.rooms : [];
    } catch (e) {
      console.error('방 상태 파일을 읽지 못했습니다 (무시):', e);
      return [];
    }
  }

  /** 곧 저장 (여러 번 불려도 한 번만 쓴다) */
  schedule(): void {
    this.dirty = true;
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush();
    }, DEBOUNCE_MS);
  }

  /** 지금 바로 저장 (종료 신호에서) */
  flush(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.dirty) return;
    this.dirty = false;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify({ v: 1, savedAt: Date.now(), rooms: this.collect() }));
      renameSync(tmp, this.file);
    } catch (e) {
      console.error('방 상태를 저장하지 못했습니다:', e);
    }
  }
}
