// Recent transfers panel: row template and empty state; recent.view.ts fills it (build time only).
import { Button } from "@nguirim/web/ui/button.tsx";
import { ArrowDownToLine, ArrowUpFromLine, History } from "lucide-react";
import { Panel } from "./panel.ui.tsx";

export function RecentPanel() {
  return (
    <Panel
      id="recent"
      title="Recent transfers"
      back
      action={
        <Button data-ui="recent-clear" data-show="recent-any" hidden variant="ghost" size="sm">
          Clear
        </Button>
      }
    >
      <p className="text-sm text-muted-foreground">
        The last 20 transfers on this computer. Codes are never kept.
      </p>
      <ul data-recent-list="" aria-label="Recent transfers" className="surface divide-y" />
      <template data-recent-row="">
        <li className="flex items-center gap-3 px-3 py-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-full border bg-muted/50">
            <ArrowUpFromLine data-dir="sent" aria-hidden="true" className="size-4" />
            <ArrowDownToLine data-dir="received" aria-hidden="true" className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <p data-name="" className="truncate text-sm font-medium" />
            <p data-meta="" className="truncate text-xs text-muted-foreground" />
          </div>
          <Button data-reveal="" variant="ghost" size="sm">
            Show
          </Button>
        </li>
      </template>
      <div
        data-show="recent-empty"
        className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-4 py-10 text-center"
      >
        <History aria-hidden="true" className="size-6 text-muted-foreground" />
        <p className="font-medium">No transfers yet</p>
        <p className="max-w-xs text-sm text-muted-foreground">
          Files and text you send or receive show up here, so you can find them again.
        </p>
      </div>
    </Panel>
  );
}
