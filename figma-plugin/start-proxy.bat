@echo off
title Urbanaut Banner Proxy
cd /d "%~dp0"
echo Starting proxy on http://localhost:3456 ...
node proxy.mjs
pause
