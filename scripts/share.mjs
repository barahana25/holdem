// 이 PC를 서버로 외부 공개 (D-036): 운영 빌드 → 서버(5300) → Cloudflare 빠른 터널. 사용: npm run share
// 계정 없이 https://xxxx.trycloudflare.com 주소가 생긴다. 이 창을 닫거나 PC가 꺼지면 접속이 끊기고, 다시 실행하면 주소가 바뀐다.
import { execSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';

const PORT = process.env.PORT ?? '5300';
const CF = ['C:/Program Files (x86)/cloudflared/cloudflared.exe', 'C:/Program Files/cloudflared/cloudflared.exe'].find(existsSync) ?? 'cloudflared';

// 시작 전에 준비물을 확인한다: 서버 DB(node:sqlite)는 Node 22.13 이상, 터널은 cloudflared
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(`Node.js ${process.versions.node}로는 서버를 띄울 수 없습니다. 22.13 이상(LTS 권장)을 https://nodejs.org 에서 설치하세요.`);
  process.exit(1);
}
const hasCf = () => {
  if (CF !== 'cloudflared') return true;
  try {
    execSync('cloudflared --version', { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};
if (!hasCf()) {
  console.error('cloudflared가 없습니다. 설치: winget install --id Cloudflare.cloudflared  (또는 https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/ )');
  process.exit(1);
}

console.log('1/3 빌드 중…');
execSync('npm run build', { stdio: 'inherit' });

console.log(`2/3 서버 시작 (포트 ${PORT})`);
const server = spawn('npx', ['tsx', 'server/index.ts'], { stdio: 'inherit', shell: true, env: { ...process.env, PORT, HOST: '127.0.0.1' } });

console.log('3/3 Cloudflare 터널 여는 중…');
const tunnel = spawn(CF, ['tunnel', '--no-autoupdate', '--url', `http://localhost:${PORT}`]);
let shown = false;
const watch = (buf) => {
  const m = String(buf).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
  if (m && !shown) {
    shown = true;
    console.log(`\n  ▶ 외부 접속 주소: ${m[0]}\n    (이 창을 닫으면 끊깁니다. Ctrl+C로 종료)\n`);
    // 실행할 때마다 주소가 바뀌므로 파일에도 남긴다
    mkdirSync('data', { recursive: true });
    writeFileSync('data/share-url.txt', `${m[0]}\n${new Date().toLocaleString('ko-KR')}\n`);
  }
};
tunnel.stdout.on('data', watch);
tunnel.stderr.on('data', watch);

const stop = () => {
  tunnel.kill();
  server.kill();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
// 서버가 죽으면(포트가 이미 쓰이는 중 등) 빈 주소만 남지 않게 터널도 닫는다
server.on('exit', (code) => {
  console.error(`서버 종료 (코드 ${code}). 포트 ${PORT}을 다른 프로그램이 쓰고 있는지 확인하세요`);
  stop();
});
tunnel.on('error', (e) => {
  console.error(`터널을 열 수 없습니다: ${e.message}`);
  stop();
});
tunnel.on('exit', (code) => {
  console.error(`터널 종료 (코드 ${code})`);
  stop();
});
