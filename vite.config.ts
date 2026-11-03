import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// 5173은 Windows 예약 포트 범위와 겹칠 때가 있어 5199를 쓴다.
export default defineConfig({
  plugins: [react()],
  // 개발 중에는 /api(계정·랭킹·공유)를 게임 서버(5200)로 넘긴다. 배포에서는 같은 서버가 처리한다 (D-040)
  server: { port: 5199, strictPort: true, proxy: { '/api': 'http://localhost:5200' } },
  worker: { format: 'es' },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
