@echo off
chcp 65001 >nul
echo ============================================
echo   听力音频服务 + 公网隧道 一键启动
echo ============================================
cd /d "C:\Users\Administrator\生成音频"

echo [1/2] 启动音频服务（端口 8790）...
start /b node src/server.js
timeout /t 2 >nul

echo [2/2] 启动 Cloudflare 隧道...
echo 等待几秒后，下方会出现公网地址（https://xxx.trycloudflare.com）
echo 把这个地址发给别人即可访问。
echo 关闭此窗口 = 停止隧道和服务。
echo ============================================
./cloudflared.exe tunnel --url http://127.0.0.1:8790 --no-autoupdate
