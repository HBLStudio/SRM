Option Explicit
Dim args, i, cmd, shell, code
Set args = WScript.Arguments
If args.Count < 1 Then WScript.Quit 1
cmd = """" & Replace(args(0), """", """""") & """"
For i = 1 To args.Count - 1
  cmd = cmd & " """ & Replace(args(i), """", """""") & """"
Next
Set shell = CreateObject("WScript.Shell")
code = shell.Run(cmd, 0, True)
WScript.Quit code
