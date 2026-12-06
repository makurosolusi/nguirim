import { Cable, Globe, HouseWifi, KeyRound, Send, Terminal } from "lucide-react";
import { EXAMPLE_CODE } from "../site.ts";
import { Code, card, Section, Tabs } from "../ui.tsx";

const steps = [
  {
    icon: Send,
    title: "Send",
    body: (
      <>
        Run <Code>nguirim send photo.jpg</Code>. You get a fresh three-word code, valid for 10
        minutes and good for one transfer.
      </>
    ),
  },
  {
    icon: KeyRound,
    title: "Share the code",
    body: (
      <>
        Say it out loud or message it: <Code>{EXAMPLE_CODE}</Code>. Easy to type on a phone, and a
        typo per word is forgiven.
      </>
    ),
  },
  {
    icon: Terminal,
    title: "Receive",
    body: (
      <>
        Run <Code>nguirim {EXAMPLE_CODE}</Code> on the other device. Keys are agreed, data streams
        encrypted, files land in the current folder.
      </>
    ),
  },
];

const rungs = [
  {
    icon: HouseWifi,
    name: "LAN direct",
    body: "Sender listens on a random TCP port, receiver connects straight to it. Data never leaves your network.",
  },
  {
    icon: Cable,
    name: "WebSocket relay",
    body: "One encrypted stream through the relay, resumed if the connection drops.",
  },
  {
    icon: Globe,
    name: "HTTP relay",
    body: "When proxies block WebSockets, encrypted chunks travel as plain HTTP requests.",
  },
];

function Ladder({ active }: { active: number }) {
  return (
    <ol className="grid grid-cols-1 gap-3">
      {rungs.map((r, i) => {
        const state = i < active ? "Tried, unreachable" : i === active ? "Used" : "Not needed";
        const tone =
          i === active
            ? "border-accent bg-accent-soft/60 ring-1 ring-accent"
            : "border-line bg-card opacity-60";
        return (
          <li key={r.name} className={`flex items-start gap-4 rounded-xl border p-4 ${tone}`}>
            <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-soft text-accent">
              <r.icon aria-hidden="true" className="size-5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 font-semibold">
                <span>
                  {i + 1}. {r.name}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 font-mono text-[11px] font-medium ${i === active ? "bg-accent text-bg" : "bg-soft text-muted"}`}
                >
                  {state}
                </span>
              </p>
              <p className="mt-1 text-sm text-muted">{r.body}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

const scenarios = [
  { key: "lan", label: "Same Wi-Fi", active: 0 },
  { key: "ws", label: "Different networks", active: 1 },
  { key: "http", label: "Strict proxy", active: 2 },
].map((s) => ({ key: s.key, label: s.label, content: <Ladder active={s.active} /> }));

export function HowItWorks() {
  return (
    <Section
      id="how"
      eyebrow="How it works"
      title="Three steps, then the fastest path wins."
      lead="No pairing screens, no accounts, no prompts on the receiving side."
    >
      <ol className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {steps.map((s, i) => (
          <li key={s.title} className={`${card} relative p-6`}>
            <span
              aria-hidden="true"
              className="absolute top-5 right-6 font-mono text-5xl font-bold text-line"
            >
              {i + 1}
            </span>
            <span className="grid size-11 place-items-center rounded-xl bg-accent-soft text-accent">
              <s.icon aria-hidden="true" className="size-5" />
            </span>
            <h3 className="mt-5 text-lg font-semibold">{s.title}</h3>
            <p className="mt-2 text-muted">{s.body}</p>
          </li>
        ))}
      </ol>

      <div className="mt-16 grid grid-cols-1 gap-10 lg:grid-cols-[1fr_1.3fr] lg:items-start">
        <div>
          <h3 className="text-2xl font-bold tracking-tight">The transport ladder</h3>
          <p className="mt-3 text-muted">
            nguirim tries the fastest route first and falls back on its own. Pick a network to see
            which rung carries your data. The sender ends with <Code>via LAN</Code> or{" "}
            <Code>via relay</Code>, so you always know.
          </p>
          <p className="mt-3 text-sm text-muted">
            Debugging a network? <Code>NGUIRIM_TRANSPORT=lan|ws|http</Code> forces one path.
          </p>
        </div>
        <Tabs id="net" label="Network scenario" tabs={scenarios} />
      </div>
    </Section>
  );
}
