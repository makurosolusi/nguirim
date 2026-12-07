// Building blocks of the desktop-only panels (rendered at build time only).
import { Button } from "@nguirim/web/ui/button.tsx";
import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";

/** A desktop panel (Settings, Recent, Welcome): hidden until main.ts shows it in place of the tabs. */
export function Panel(props: {
  id: string;
  title: string;
  /** Back button in the header (not on the welcome screen). */
  back?: boolean;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section data-show={`panel-${props.id}`} hidden aria-labelledby={`${props.id}-title`}>
      <div className="space-y-4">
        {(props.back || props.action) && (
          <div className="flex items-center gap-2">
            {props.back && (
              <Button data-ui="close-panel" variant="ghost" size="icon-sm" aria-label="Back">
                <ArrowLeft aria-hidden="true" />
              </Button>
            )}
            <h2
              id={`${props.id}-title`}
              tabIndex={-1}
              data-panel-focus=""
              className="text-lg font-semibold tracking-tight outline-none"
            >
              {props.title}
            </h2>
            {props.action && <div className="ml-auto">{props.action}</div>}
          </div>
        )}
        {props.children}
      </div>
    </section>
  );
}

/** Local-network check: status dot, title, detail and the button that runs the bridge `probe`. */
export function ProbeCheck({ bare = false }: { bare?: boolean }) {
  return (
    <div className={`flex items-start gap-3 ${bare ? "px-4 py-3" : "rounded-lg border p-3"}`}>
      <span aria-hidden="true" data-probe-dot="" data-state="idle" className="probe-dot mt-1.5" />
      <div className="min-w-0 flex-1" aria-live="polite">
        <p data-text="probe-title" className="text-sm font-medium">
          Not checked yet
        </p>
        <p data-text="probe-detail" className="text-sm text-muted-foreground">
          The check takes about a second.
        </p>
      </div>
      <Button data-ui="probe" variant="outline" size="sm">
        Check
      </Button>
    </div>
  );
}

/** A settings row: label and explanation on the left, a switch on the right. */
export function SwitchRow(props: { id: string; label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 px-4 py-3">
      <div className="space-y-1">
        <label htmlFor={`set-${props.id}`} className="flex items-center gap-2 text-sm font-medium">
          {props.label}
        </label>
        <p id={`set-${props.id}-desc`} className="text-sm text-muted-foreground">
          {props.children}
        </p>
      </div>
      <input
        id={`set-${props.id}`}
        type="checkbox"
        data-setting={props.id}
        aria-describedby={`set-${props.id}-desc`}
        className="switch mt-0.5"
      />
    </div>
  );
}

/** A titled group of rows. */
export const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="space-y-2">
    <h3 className="px-1 text-xs font-medium text-muted-foreground uppercase">{title}</h3>
    <div className="surface divide-y">{children}</div>
  </div>
);
