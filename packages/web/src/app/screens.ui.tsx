// Building blocks shared by the Send and Receive screens (rendered at build time only).
import { Check, CircleAlert, FileStack, Lock } from "lucide-react";
import type { ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert.tsx";
import { Badge } from "../ui/badge.tsx";
import { Button } from "../ui/button.tsx";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../ui/card.tsx";
import { Progress, Tooltip } from "../ui/display.tsx";
import type { ViewState } from "./view.ts";

/** One screen of the state machine as a Card; only `initial` is visible in the prerendered HTML. */
export function View(props: {
  id: ViewState;
  title: string;
  description?: ReactNode;
  initial?: boolean;
  /** Step timeline: labels and the index of the current step (labels.length = all done). */
  steps?: { labels: readonly string[]; current: number };
  children?: ReactNode;
}) {
  return (
    <section data-view={props.id} aria-labelledby={`${props.id}-title`} hidden={!props.initial}>
      <Card>
        <CardHeader>
          <CardTitle
            as="h2"
            id={`${props.id}-title`}
            tabIndex={-1}
            data-focus=""
            className="text-lg outline-none"
          >
            {props.title}
          </CardTitle>
          {props.description && <CardDescription>{props.description}</CardDescription>}
        </CardHeader>
        {props.steps && (
          <CardContent>
            <Steps {...props.steps} />
          </CardContent>
        )}
        <CardContent className="space-y-5">{props.children}</CardContent>
      </Card>
    </section>
  );
}

/** Static step timeline: done steps get a check, the current one a ring (ui/components.css). */
function Steps({ labels, current }: { labels: readonly string[]; current: number }) {
  const shown = Math.min(current, labels.length - 1);
  return (
    <div>
      <ol aria-label="Steps" className="steps">
        {labels.map((label, i) => {
          const state = i < current ? "done" : i === current ? "current" : "upcoming";
          return (
            <li
              key={label}
              data-state={state}
              aria-current={state === "current" ? "step" : undefined}
              className="step"
            >
              <span aria-hidden="true" className="step-dot">
                {state === "done" ? "✓" : i + 1}
              </span>
              <span className="step-label">{label}</span>
              {i < labels.length - 1 && <span aria-hidden="true" className="step-line" />}
            </li>
          );
        })}
      </ol>
      <p className="mt-2 text-xs text-muted-foreground sm:hidden">
        {current >= labels.length
          ? "All steps done"
          : `Step ${shown + 1} of ${labels.length}: ${labels[shown]}`}
      </p>
    </div>
  );
}

/** Live progress: what, transport badge with explanation, bar, percent, bytes, speed, ETA. */
export function TransferBlock({ id }: { id: string }) {
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-lg border bg-muted/50">
          <FileStack aria-hidden="true" className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p data-text="what" className="truncate font-medium" />
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            <Lock aria-hidden="true" className="size-3" /> End-to-end encrypted
          </p>
        </div>
        <Tooltip id={`${id}-transport-tip`} tip={<span data-text="transport-tip" />}>
          <Badge variant="outline">
            <span data-text="transport" />
          </Badge>
        </Tooltip>
      </div>
      <Progress aria-label="Transfer progress" />
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span data-text="percent" className="font-medium tabular-nums">
          0%
        </span>
        <span data-text="progress-text" className="text-muted-foreground tabular-nums" />
      </div>
      <dl className="grid grid-cols-2 gap-3">
        <Stat label="Speed" k="speed" />
        <Stat label="Time left" k="eta" />
      </dl>
    </div>
  );
}

function Stat({ label, k }: { label: string; k: string }) {
  return (
    <div className="rounded-lg border px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd data-text={k} className="font-medium tabular-nums">
        —
      </dd>
    </div>
  );
}

/** Done screen body: success line and a summary table filled by progress.view. */
export function DoneSummary({ prefix }: { prefix: "send" | "receive" }) {
  const rows = [
    ["What", "what"],
    ["Size", "size"],
    ["Time", "time"],
    ["Average speed", "speed"],
    ["Route", "route"],
  ];
  return (
    <>
      <div className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-success/10 text-success">
          <Check aria-hidden="true" className="size-5" />
        </span>
        <p data-text={`${prefix}-done`} className="font-medium" />
      </div>
      <dl className="divide-y rounded-lg border text-sm">
        {rows.map(([label, k]) => (
          <div key={k} className="flex justify-between gap-4 px-3 py-2">
            <dt className="text-muted-foreground">{label}</dt>
            <dd
              data-text={`${prefix}-sum-${k}`}
              className="min-w-0 truncate text-right font-medium"
            />
          </div>
        ))}
      </dl>
    </>
  );
}

/** Error screen body: a destructive Alert with the one-sentence message, then one action. */
export function ErrorBody(props: { k: string; title: string; action: string; label: string }) {
  return (
    <>
      <Alert variant="destructive">
        <CircleAlert aria-hidden="true" />
        <AlertTitle>{props.title}</AlertTitle>
        <AlertDescription>
          <p role="alert" data-text={props.k} />
        </AlertDescription>
      </Alert>
      <Button action={props.action}>{props.label}</Button>
    </>
  );
}

/** A row of actions. */
export const Actions = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">{children}</div>
);
