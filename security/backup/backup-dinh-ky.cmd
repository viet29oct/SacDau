@echo off
rem Task Scheduler goi file nay moi ngay (task "SacDau backup DB").
rem Sao luu DB, chep them 1 ban sang OneDrive, ghi log vao %USERPROFILE%\sacdau-backups\backup.log
set "COPY_TO=%USERPROFILE:\=/%/OneDrive/SacDau-backups"
if not exist "%USERPROFILE%\sacdau-backups" mkdir "%USERPROFILE%\sacdau-backups"
echo ==== %date% %time% >> "%USERPROFILE%\sacdau-backups\backup.log"
"C:\Program Files\Git\bin\bash.exe" "%~dp0backup-db.sh" >> "%USERPROFILE%\sacdau-backups\backup.log" 2>&1
