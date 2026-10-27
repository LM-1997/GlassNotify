@echo off
setlocal
rem Compile the notification listener with the in-box .NET Framework csc.exe.
rem No .NET SDK required. ASCII only: cmd.exe reads this file in the ANSI codepage.
set CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe
set SRC=%~dp0NotificationListener.cs
set OUT=%~dp0NotificationListener.exe
set WINMD=%WINDIR%\System32\WinMetadata
set GAC=%WINDIR%\Microsoft.NET\assembly\GAC_MSIL
set SR=%GAC%\System.Runtime\v4.0_4.0.0.0__b03f5f7f11d50a3a\System.Runtime.dll
set SO=%GAC%\System.ObjectModel\v4.0_4.0.0.0__b03f5f7f11d50a3a\System.ObjectModel.dll
set SRIWR=%GAC%\System.Runtime.InteropServices.WindowsRuntime\v4.0_4.0.0.0__b03f5f7f11d50a3a\System.Runtime.InteropServices.WindowsRuntime.dll
set UIAC=%GAC%\UIAutomationClient\v4.0_4.0.0.0__31bf3856ad364e35\UIAutomationClient.dll
set UIAT=%GAC%\UIAutomationTypes\v4.0_4.0.0.0__31bf3856ad364e35\UIAutomationTypes.dll

if not exist "%CSC%" (
  echo ERROR: csc.exe not found at %CSC%
  exit /b 1
)

"%CSC%" /nologo /target:exe /platform:anycpu /out:"%OUT%" ^
  /r:"%WINMD%\Windows.UI.winmd" ^
  /r:"%WINMD%\Windows.Foundation.winmd" ^
  /r:"%WINMD%\Windows.ApplicationModel.winmd" ^
  /r:"%WINMD%\Windows.Data.winmd" ^
  /r:"%SR%" ^
  /r:"%SO%" ^
  /r:"%SRIWR%" ^
  /r:"%UIAC%" ^
  /r:"%UIAT%" ^
  "%SRC%"
if errorlevel 1 exit /b 1
echo Listener built: %OUT%
endlocal
