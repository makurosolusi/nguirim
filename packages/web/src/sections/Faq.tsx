import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { DEFAULT_RELAY, REPO_URL } from "../site.ts";
import { Code, Section } from "../ui/layout.tsx";

const faqs: { q: string; a: ReactNode }[] = [
  {
    q: "Do I need an account or a config file?",
    a: "No. Install, run, done. A config file is optional and only stores which relay to use.",
  },
  {
    q: "What if someone guesses my code?",
    a: "They get exactly one try. A wrong guess cancels the transfer, deletes the room and tells the sender “Someone tried a wrong code”. Share codes over a channel you trust: whoever uses the code first receives the file.",
  },
  {
    q: "Does it work without internet?",
    a: (
      <>
        Both devices meet on a relay, then send directly over the LAN when they can. For fully
        offline use, run your own relay on the network and point the CLI at it with{" "}
        <Code>nguirim config -s</Code>.
      </>
    ),
  },
  {
    q: "Why did my transfer go via relay instead of LAN?",
    a: "Usually the OS firewall prompt was declined, or the Wi-Fi isolates devices (guest networks often do). Allow nguirim in the firewall and make sure both devices share a network.",
  },
  {
    q: "How big can a transfer be?",
    a: "Up to 2 GiB per transfer. Folders are sent as they are; symlinks and special files are refused.",
  },
  {
    q: "Which relay does it use by default?",
    a: (
      <>
        <Code>{DEFAULT_RELAY}</Code>. It only ever sees the room name and ciphertext. Override per
        command with <Code>-s</Code>, with <Code>NGUIRIM_SERVER</Code>, or save one with{" "}
        <Code>nguirim config -s</Code>.
      </>
    ),
  },
];

export function Faq() {
  return (
    <Section
      id="faq"
      eyebrow="FAQ"
      title="Questions, answered."
      split
      lead={
        <>
          Something missing?{" "}
          <a
            href={`${REPO_URL}/issues`}
            className="font-medium text-foreground underline underline-offset-4"
          >
            Open an issue
          </a>
          .
        </>
      }
    >
      <div>
        {faqs.map((f) => (
          <details key={f.q} className="border-b last:border-b-0">
            <summary className="flex cursor-pointer list-none items-start justify-between gap-4 rounded-md py-4 text-left font-medium outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50">
              {f.q}
              <ChevronDown
                aria-hidden="true"
                className="accordion-icon size-4 shrink-0 translate-y-0.5 text-muted-foreground transition-transform duration-200"
              />
            </summary>
            <div className="pb-4 text-sm text-muted-foreground">{f.a}</div>
          </details>
        ))}
      </div>
    </Section>
  );
}
