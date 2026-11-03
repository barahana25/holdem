import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// 5173은 Windows 예약 포트 범위와 겹칠 때가 있어 5199를 쓴다.
export default defineConfig({
  plugins: [react()],
  server: { port: 5199, strictPort: true },
  worker: { format: 'es' },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
