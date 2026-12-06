// The whole /app page: every state prerendered, only "send-idle" visible; src/app/view.ts toggles them.
import { ArrowDownToLine, ArrowUpFromLine, CircleAlert, Upload } from "lucide-react";
import { GitHubIcon } from "../sections/Header.tsx";
import { REPO_URL } from "../site.ts";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert.tsx";
import { buttonVariants } from "../ui/button.tsx";
import { Toaster } from "../ui/display.tsx";
import { Brand, container } from "../ui/layout.tsx";
import { tabsList, tabsTrigger } from "../ui/tabs.tsx";
import { ReceiveScreens } from "./ReceiveScreens.tsx";
import { SendScreens } from "./SendScreens.tsx";

const modes = [
  { key: "send", label: "Send", icon: ArrowUpFromLine },
  { key: "receive", label: "Receive", icon: ArrowDownToLine },
] as const;

export function AppPage() {
  return (
    <>
      <header className="border-b">
        <nav aria-label="Main" className={`${container} flex h-14 items-center gap-2`}>
          <Brand href="/" />
          <a
            href="/#install"
            className={`${buttonVariants("ghost", "sm")} ml-auto text-muted-foreground`}
          >
            Get the CLI
          </a>
          <a
            href={REPO_URL}
            aria-label="nguirim on GitHub"
            className={buttonVariants("ghost", "icon-sm")}
          >
            <GitHubIcon className="size-4" />
          </a>
        </nav>
      </header>
      <main
        id="main"
        tabIndex={-1}
        className="mx-auto w-full max-w-2xl space-y-6 px-4 py-8 sm:py-12"
      >
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Send or receive</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Files and text between any two devices with a three-word code. End-to-end encrypted, no
            account.
          </p>
        </div>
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
        <div data-show="unsupported" hidden>
          <Alert variant="destructive">
            <CircleAlert aria-hidden="true" />
            <AlertTitle>This browser can't run nguirim</AlertTitle>
            <AlertDescription>
              <p role="alert" data-text="unsupported" />
            </AlertDescription>
          </Alert>
        </div>
        <noscript>
          <p className="rounded-lg border px-4 py-3 text-sm">
            nguirim needs JavaScript to send and receive in the browser.
          </p>
        </noscript>
        <div data-app="">
          <SendScreens />
          <ReceiveScreens />
        </div>
      </main>
      <div
        data-drop-overlay=""
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-background/80 p-6 backdrop-blur-sm"
      >
        <div className="flex size-full max-w-2xl flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed border-primary text-center">
          <Upload aria-hidden="true" className="size-8" />
          <p className="text-lg font-medium">Drop to send</p>
          <p className="text-sm text-muted-foreground">Files and folders are added to the list.</p>
        </div>
      </div>
      <Toaster />
    </>
  );
}
