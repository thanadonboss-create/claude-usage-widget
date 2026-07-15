' start-widget.vbs — double-click to launch the Claude Usage widget.
' Runs Electron directly with no console window (unlike `npm start`).
' Works from wherever this file sits, as long as node_modules is next to it.

Set fso = CreateObject("Scripting.FileSystemObject")
Set sh  = CreateObject("WScript.Shell")

base     = fso.GetParentFolderName(WScript.ScriptFullName)
electron = base & "\node_modules\electron\dist\electron.exe"

If Not fso.FileExists(electron) Then
  MsgBox "ยังไม่ได้ติดตั้ง Electron" & vbCrLf & vbCrLf & _
         "เปิด terminal ที่โฟลเดอร์นี้แล้วรัน:  npm install" & vbCrLf & _
         "แล้วค่อยดับเบิลคลิกไฟล์นี้อีกครั้ง", vbExclamation, "Claude Usage Widget"
  WScript.Quit 1
End If

sh.CurrentDirectory = base
' window style 0 = hidden (no flash), False = don't wait for it to exit
sh.Run """" & electron & """ .", 0, False
