import { Clock, Gauge, HardDriveDownload, HouseWifi, Send, ShieldX, Users } from "lucide-react";
import type { ReactNode } from "react";
import { card, Section } from "../ui/layout.tsx";

/**
 * One live figure, filled in by scripts/stats.ts: the visible number counts up (hidden from
 * screen readers), the sr-only twin carries the final text.
 */
export function Stat({ k, placeholder = "0" }: { k: string; placeholder?: string }) {
  return (
    <span data-stat={k} className="tabular-nums">
      <span aria-hidden="true">{placeholder}</span>
      <span className="sr-only" />
    </span>
  );
}

/** Pulsing "live" dot (static with reduced motion). */
export function LiveDot() {
  return <span aria-hidden="true" className="live-dot" />;
}

/** One-line summary under the hero; prerendered hidden, revealed by scripts/stats.ts. */
export function StatsStrip() {
  return (
    <a
      href="#live"
      data-stats=""
      hidden
      className="mx-auto mt-6 flex w-fit max-w-full flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-full border border-border bg-background px-3 py-1 text-sm text-muted-foreground shadow-xs transition-colors hover:text-foreground"
    >
      <span className="inline-flex items-center gap-2 font-medium text-foreground">
        <LiveDot />
        Live
      </span>
      <span>
        <Stat k="transfers" /> sent
      </span>
      <span aria-hidden="true">·</span>
      <span>
        <Stat k="bytes" placeholder="0 B" /> moved
      </span>
      <span aria-hidden="true">·</span>
      <span>
        <Stat k="lanShare" placeholder="0%" /> over LAN
      </span>
    </a>
  );
}

function Tile(props: {
  icon: typeof Send;
  label: string;
  value: ReactNode;
  sub: ReactNode;
  extra?: ReactNode;
}) {
  return (
    <div className={`${card} flex flex-col p-6`}>
      <dt className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
        <props.icon aria-hidden="true" className="size-4 text-muted-foreground" />
        {props.label}
      </dt>
      <dd className="mt-3 text-3xl font-semibold tracking-tight tabular-nums sm:text-4xl">
        {props.value}
      </dd>
      {props.extra}
      <dd className="mt-auto pt-3 text-sm text-muted-foreground">{props.sub}</dd>
    </div>
  );
}

const today = (k: string, placeholder?: string) => (
  <span className="font-medium text-foreground">
    {" "}
    +<Stat k={k} placeholder={placeholder} /> today
  </span>
);

/** Aggregate relay counters from GET /v1/stats; hidden unless the relay answers. */
export function Live() {
  return (
    <Section
      id="live"
      eyebrow="Live"
      title="This relay, right now."
      lead={
        <>
          Counted since <Stat k="since" placeholder="launch" />. Totals only: no IP addresses, codes
          or file names are stored.
        </>
      }
      live
    >
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Tile
          icon={Send}
          label="Files & texts sent"
          value={<Stat k="transfers" />}
          sub={
            <>
              <Stat k="files" /> files · <Stat k="texts" /> texts · {today("transfersToday")}
            </>
          }
        />
        <Tile
          icon={HardDriveDownload}
          label="Data moved"
          value={<Stat k="bytes" placeholder="0 B" />}
          sub={today("bytesToday", "0 B")}
        />
        <Tile
          icon={Users}
          label="Visitors"
          value={<Stat k="visitors" />}
          sub={today("visitorsToday")}
        />
        <Tile
          icon={HouseWifi}
          label="Sent over the LAN"
          value={<Stat k="lanShare" placeholder="0%" />}
          extra={
            <dd aria-hidden="true" className="mt-4 h-1.5 overflow-hidden rounded-full bg-muted">
              <span data-bar="lanShare" className="stat-bar block h-full rounded-full bg-primary" />
            </dd>
          }
          sub="of transfers never touched the relay"
        />
        <Tile
          icon={ShieldX}
          label="Wrong-code guesses blocked"
          value={<Stat k="wrongCodes" />}
          sub="each one cancelled its room"
        />
        <Tile
          icon={Clock}
          label="Uptime"
          value={<Stat k="uptime" placeholder="0s" />}
          sub={
            <>
              {/* Count last: "N transfers" would read "1 transfers"; the number is only known at runtime. */}
              Transfers in progress: <Stat k="activeRooms" />
            </>
          }
        />
      </dl>
      <p className="mt-6 flex gap-2 text-sm text-muted-foreground">
        <Gauge aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <span>
          Average speed <Stat k="avgSpeed" placeholder="0 B/s" />, peak{" "}
          <Stat k="maxSpeed" placeholder="0 B/s" />. LAN figures are reported by the sending device.
        </span>
      </p>
    </Section>
  );
}
