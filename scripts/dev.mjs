// 개발용: vite(클라이언트 5199)와 온라인 서버(5200)를 함께 띄운다. 사용: npm run dev
import { spawn } from 'node:child_process';

const procs = [
  spawn('npx', ['vite'], { stdio: 'inherit', shell: true }),
  spawn('npx', ['tsx', 'watch', 'server/index.ts'], { stdio: 'inherit', shell: true }),
];
const stop = () => procs.forEach((p) => p.kill());
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
procs.forEach((p) => p.on('exit', (code) => { if (code && code !== 0) { stop(); process.exit(code); } }));
