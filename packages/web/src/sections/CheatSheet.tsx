import { EXAMPLE_CODE, EXAMPLE_RELAY } from "../site.ts";
import { CopyButton, card, Section } from "../ui/layout.tsx";

const groups: { title: string; rows: [cmd: string, what: string][] }[] = [
  {
    title: "Send",
    rows: [
      ["nguirim send report.pdf", "one file"],
      ["nguirim send photos/ notes.txt", "folders and several items"],
      ['nguirim send -t "meeting at 3"', "text"],
      ["nguirim send -c", "the clipboard"],
      ["echo hello | nguirim send", "piped input, sent as text"],
    ],
  },
  {
    title: "Receive",
    rows: [
      [`nguirim ${EXAMPLE_CODE}`, "files go to the current folder"],
      [`nguirim ${EXAMPLE_CODE} -o ~/Downloads`, "save somewhere else"],
      [`nguirim ${EXAMPLE_CODE} -c`, "text goes to the clipboard"],
      [`nguirim ${EXAMPLE_CODE} > out.txt`, "text goes to stdout"],
      [`nguirim ${EXAMPLE_CODE} --ask`, "confirm before receiving"],
    ],
  },
  {
    title: "Manage",
    rows: [
      [`nguirim config -s ${EXAMPLE_RELAY}`, "use your own relay"],
      ["nguirim config", "show the relay in effect"],
      ["nguirim config --reset", "back to the default relay"],
      ["nguirim update", "signed self-update"],
      ["nguirim --help", "all options"],
    ],
  },
];

export function CheatSheet() {
  return (
    <Section
      id="commands"
      eyebrow="Cheat sheet"
      title="Every command you will need."
      lead="Click to copy. That is the whole manual, give or take a flag."
    >
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {groups.map((g) => (
          <div key={g.title} className={`${card} overflow-hidden`}>
            <h3 className="border-b border-border bg-muted/50 px-5 py-3 text-sm font-semibold">
              {g.title}
            </h3>
            <ul className="divide-y divide-border">
              {g.rows.map(([cmd, what]) => (
                <li key={cmd} className="flex items-center gap-3 py-2.5 pr-3 pl-5">
                  <div className="min-w-0 flex-1">
                    <code className="block overflow-x-auto font-mono text-[13px] whitespace-nowrap">
                      {cmd}
                    </code>
                    <span className="text-xs text-muted-foreground">{what}</span>
                  </div>
                  <CopyButton text={cmd} label={`Copy: ${cmd}`} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Section>
  );
}
