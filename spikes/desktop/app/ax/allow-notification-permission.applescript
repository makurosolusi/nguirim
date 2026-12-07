-- SPIKE: do not merge into packages/
tell application "System Events" to tell process "NotificationCenter"
  set els to entire contents of window 1
  repeat with e in els
    try
      repeat with a in actions of e
        set n to name of a
        if n contains "Name:Allow" then
          perform a
          return "clicked Allow"
        end if
      end repeat
    end try
  end repeat
  return "no allow action"
end tell
