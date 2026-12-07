-- SPIKE: do not merge into packages/
on run argv
  set want to item 1 of argv
  tell application "System Events" to tell process "NotificationCenter"
    set els to entire contents of window 1
    repeat with e in els
      try
        repeat with a in actions of e
          if (name of a) contains ("Name:" & want) then
            perform a
            return "clicked " & want
          end if
        end repeat
      end try
    end repeat
    return "no action " & want
  end tell
end run
