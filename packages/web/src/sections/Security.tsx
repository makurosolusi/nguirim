import {
  BadgeCheck,
  EyeOff,
  KeyRound,
  Laptop,
  Lock,
  Server,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import { PROTOCOL_URL } from "../site.ts";
import { card, Section } from "../ui/layout.tsx";

const points = [
  {
    icon: KeyRound,
    title: "The code is the key",
    body: "Both sides run CPace, a password-authenticated key exchange, on the code. They agree on a key without ever sending it, then confirm they got the same one.",
  },
  {
    icon: ShieldCheck,
    title: "One guess, then it's gone",
    body: "A wrong code cancels the transfer and deletes the room. A second join is refused, so a short code cannot be brute-forced.",
  },
  {
    icon: Lock,
    title: "AES-256-GCM, streamed",
    body: "Data is sealed in 64 KiB authenticated records. Any tampering is detected and the transfer stops.",
  },
  {
    icon: BadgeCheck,
    title: "Signed releases",
    body: "Binaries ship with SHA-256 sums signed by minisign; the installer and nguirim update verify them.",
  },
];

function Node({ icon: Icon, label }: { icon: typeof Laptop; label: string }) {
  return (
    <div className="flex flex-col items-center gap-2">
      <span className="grid size-14 place-items-center rounded-xl border border-border bg-card shadow-sm">
        <Icon aria-hidden="true" className="size-6" />
      </span>
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
    </div>
  );
}

function Wire() {
  return (
    <div
      aria-hidden="true"
      className="relative mb-6 h-px flex-1 border-t-2 border-dashed border-border"
    >
      <Lock className="absolute -top-2.5 left-1/2 size-4 -translate-x-1/2 bg-card text-muted-foreground" />
    </div>
  );
}

export function Security() {
  return (
    <Section
      id="security"
      eyebrow="Security"
      title="The relay is blind. By design."
      lead="Encryption happens on your devices. The relay passes along bytes it cannot read."
      className="border-y border-border bg-muted/50"
    >
      <figure className={`${card} p-6 sm:p-10`}>
        <div className="flex items-center gap-2 sm:gap-4">
          <Node icon={Laptop} label="Sender" />
          <Wire />
          <div className="flex flex-col items-center gap-2">
            <span className="grid size-14 place-items-center rounded-xl border border-dashed border-border bg-muted">
              <Server aria-hidden="true" className="size-6 text-muted-foreground" />
            </span>
            <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
              <EyeOff aria-hidden="true" className="size-3.5" /> Relay
            </span>
          </div>
          <Wire />
          <Node icon={Smartphone} label="Receiver" />
        </div>
        <figcaption className="mx-auto mt-8 max-w-xl rounded-lg border bg-muted/50 p-4 font-mono text-xs leading-6 text-muted-foreground">
          <span className="text-foreground">what the relay sees:</span> room{" "}
          <span className="text-foreground">sapi</span>
          {" · "}9f2c 71ab e04d 3b8a 55c1 0d7e …{" "}
          <span className="text-foreground">(ciphertext)</span>
        </figcaption>
      </figure>

      <ul className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2">
        {points.map((p) => (
          <li key={p.title} className={`${card} flex gap-4 p-6`}>
            <p.icon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
            <div>
              <h3 className="font-semibold">{p.title}</h3>
              <p className="mt-1.5 text-sm text-muted-foreground">{p.body}</p>
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-6 text-sm text-muted-foreground">
        Only the first word names the room; the other two are the password. Full details in the{" "}
        <a href={PROTOCOL_URL} className="font-medium text-foreground underline underline-offset-4">
          protocol notes
        </a>
        .
      </p>
    </Section>
  );
}
