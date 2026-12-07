// The whole desktop window: header, Send/Receive tabs (web screens, desktop variant), panels, dialog.
import { ReceiveScreens } from "@nguirim/web/app/ReceiveScreens.tsx";
import { SendScreens } from "@nguirim/web/app/SendScreens.tsx";
import { Alert, AlertDescription, AlertTitle } from "@nguirim/web/ui/alert.tsx";
import { Button } from "@nguirim/web/ui/button.tsx";
import { Kbd, Toaster } from "@nguirim/web/ui/display.tsx";
import { Logo } from "@nguirim/web/ui/layout.tsx";
import { tabsList, tabsTrigger } from "@nguirim/web/ui/tabs.tsx";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  CircleAlert,
  History,
  Keyboard,
  Settings,
  Upload,
  X,
} from "lucide-react";
import { OnboardingPanel } from "./OnboardingPanel.tsx";
import { RecentPanel } from "./RecentPanel.tsx";
import { SettingsPanel } from "./SettingsPanel.tsx";
import { SHORTCUTS } from "./shortcut.keys.ts";

const modes = [
  { key: "send", label: "Send", icon: ArrowUpFromLine },
  { key: "receive", label: "Receive", icon: ArrowDownToLine },
] as const;

const tools = [
  { ui: "recent", label: "Recent transfers", icon: History },
  { ui: "help", label: "Keyboard shortcuts", icon: Keyboard },
  { ui: "settings", label: "Settings", icon: Settings },
] as const;

/** A key cap; "mod" becomes ⌘ or Ctrl at run time. */
const Key = ({ k }: { k: string }) =>
  k === "mod" ? (
    <Kbd>
      <span data-text="mod">⌘</span>
    </Kbd>
  ) : (
    <Kbd>{k}</Kbd>
  );

function ShortcutsDialog() {
  return (
    <dialog
      data-shortcuts=""
      aria-labelledby="shortcuts-title"
      className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-xl border bg-popover p-0 text-popover-foreground shadow-lg backdrop:bg-black/50"
    >
      <div className="flex items-center justify-between border-b px-4 py-3">
        <h2 id="shortcuts-title" className="font-semibold tracking-tight">
          Keyboard shortcuts
        </h2>
        <Button data-ui="close-help" variant="ghost" size="icon-sm" aria-label="Close">
          <X aria-hidden="true" />
        </Button>
      </div>
      <dl className="divide-y px-4 py-1 text-sm">
        {SHORTCUTS.map((s) => (
          <div key={s.label} className="flex items-center justify-between gap-4 py-2">
            <dt className="text-muted-foreground">{s.label}</dt>
            <dd className="flex shrink-0 gap-1">
              {s.keys.map((k) => (
                <Key key={k} k={k} />
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </dialog>
  );
}

export function DesktopPage() {
  return (
    <>
      <header className="border-b">
        <nav aria-label="Main" className="mx-auto flex h-12 max-w-xl items-center gap-1 px-4">
          <span className="flex items-center gap-2 font-semibold tracking-tight select-none">
            <Logo className="size-5 text-foreground" />
            nguirim
          </span>
          <div className="ml-auto flex items-center gap-0.5">
            {tools.map((t) => (
              <Button
                key={t.ui}
                data-ui={t.ui}
                variant="ghost"
                size="icon-sm"
                aria-label={t.label}
                title={t.label}
                className="text-muted-foreground aria-pressed:bg-accent aria-pressed:text-foreground"
              >
                <t.icon aria-hidden="true" />
              </Button>
            ))}
          </div>
        </nav>
      </header>
      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-xl space-y-4 px-4 py-4">
        <div data-show="no-tauri" hidden>
          <Alert variant="destructive">
            <CircleAlert aria-hidden="true" />
            <AlertTitle>Open nguirim from the desktop app</AlertTitle>
            <AlertDescription>
              <p>This page needs the nguirim app around it to reach files and the network.</p>
            </AlertDescription>
          </Alert>
        </div>
        <div data-show="main" className="space-y-4">
          <div className={`${tabsList} w-full`}>
            {modes.map((m) => (
              <button
                key={m.key}
                type="button"
                data-mode={m.key}
                aria-pressed={m.key === "send"}
                className={tabsTrigger}
              >
                <m.icon aria-hidden="true" /> {m.label}
              </button>
            ))}
          </div>
          <div data-app="">
            <SendScreens desktop />
            <ReceiveScreens desktop />
          </div>
        </div>
        <RecentPanel />
        <SettingsPanel />
        <OnboardingPanel />
      </main>
      <div
        data-drop-overlay=""
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm"
      >
        <div className="flex size-full flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed border-primary text-center">
          <Upload aria-hidden="true" className="size-8" />
          <p className="text-lg font-medium">Drop to send</p>
          <p data-text="drop-hint" className="text-sm text-muted-foreground">
            Files and folders are added to the Send list.
          </p>
        </div>
      </div>
      <ShortcutsDialog />
      <Toaster />
    </>
  );
}
