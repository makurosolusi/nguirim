/** Usage text printed by `nguirim --help`. */
export const HELP = `nguirim — send files, folders and text between devices with a three-word code.

Usage:
  nguirim send <files or folders...>   send files; prints a code like sapi-kuda-kerbau
  nguirim send -t "text"               send text (or: echo hi | nguirim send)
  nguirim send -c                      send the clipboard
  nguirim <code>                       receive, e.g. nguirim sapi-kuda-kerbau
  nguirim update                       update nguirim
  nguirim bridge                       JSON-lines mode for the desktop app (not for typing)
  nguirim config -s <url>              save the server (no -s: show it; --reset: back to default)

Options:
  -o <dir>         save received files in <dir> (default: current folder)
  -c               receive: copy text to the clipboard; send: send the clipboard
  -t               send the given words (or stdin) as text
  -s, --server <url>  use another server (or set NGUIRIM_SERVER)
  --ask            ask before receiving
  --force          overwrite same-named files (folders merge) instead of renaming
  -q, --quiet      only print errors and the code
  -h, --help       show this help
  -v, --version    show the version
`;
