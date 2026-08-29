@echo off
rem Launcher used by the MentorPlatform_Backend scheduled task.
cd /d "%~dp0..\backend"
call npm run dev
