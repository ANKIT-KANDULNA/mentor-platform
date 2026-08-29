@echo off
rem Launcher used by the MentorPlatform_Frontend scheduled task (HTTPS dev server).
cd /d "%~dp0..\frontend"
call npm run dev:https
