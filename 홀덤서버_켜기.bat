@echo off
rem Hold'em 최초 실행/공개: 게이트웨이(5300) -> Cloudflare. 이후 배포는 npm run release + npm run deploy.
chcp 65001 >nul
cd /d "%~dp0"
title Hold'em 서버
where node >nul 2>nul || (echo Node.js가 없습니다. https://nodejs.org 에서 설치하세요. & pause & exit /b 1)
if not exist node_modules (
  echo 처음 실행: 패키지 설치 중...
  call npm install || (pause & exit /b 1)
)
call npm run share
echo.
echo 서버가 종료되었습니다. 주소는 실행할 때마다 바뀝니다. 마지막 주소: data\share-url.txt
pause
