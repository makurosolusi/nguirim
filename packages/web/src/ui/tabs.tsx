// shadcn/ui Tabs as prerendered ARIA tabs (first tab selected); switching lives in scripts/tabs.ts.
import type { ReactNode } from "react";

/** TabsList class (ui/components.css). */
export const tabsList = "tabs-list";
/** TabsTrigger class; active state via aria-selected or aria-pressed. */
export const tabsTrigger = "tabs-trigger";

export interface Tab {
  key: string;
  label: ReactNode;
  content: ReactNode;
}

/** shadcn Tabs. */
export function Tabs(props: { id: string; label: string; tabs: Tab[]; detectOs?: boolean }) {
  return (
    <div>
      <div
        role="tablist"
        aria-label={props.label}
        data-detect-os={props.detectOs ? "" : undefined}
        className={tabsList}
      >
        {props.tabs.map((t, i) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            id={`${props.id}-tab-${t.key}`}
            data-key={t.key}
            aria-controls={`${props.id}-panel-${t.key}`}
            aria-selected={i === 0}
            tabIndex={i === 0 ? 0 : -1}
            className={tabsTrigger}
          >
            {t.label}
          </button>
        ))}
      </div>
      {props.tabs.map((t, i) => (
        <div
          key={t.key}
          role="tabpanel"
          id={`${props.id}-panel-${t.key}`}
          aria-labelledby={`${props.id}-tab-${t.key}`}
          hidden={i !== 0}
          className="mt-4 outline-none"
        >
          {t.content}
        </div>
      ))}
    </div>
  );
}
