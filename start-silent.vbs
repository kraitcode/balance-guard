Set shell = CreateObject("WScript.Shell")
workDir = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = workDir
shell.Run "node src\index.mjs", 0, False
