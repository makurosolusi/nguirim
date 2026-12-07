-- SPIKE: do not merge into packages/
on run argv
  set want to item 1 of argv
  tell application "System Events"
    repeat with p in (every process whose background only is false or background only is true)
      try
        repeat with w in windows of p
          try
            if exists (button want of w) then
              click button want of w
              return "clicked " & want & " in " & (name of p)
            end if
          end try
          try
            if exists (button want of sheet 1 of w) then
              click button want of sheet 1 of w
              return "clicked sheet " & want & " in " & (name of p)
            end if
          end try
        end repeat
      end try
    end repeat
  end tell
  return "not found"
end run
