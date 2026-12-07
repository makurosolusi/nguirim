// First-run welcome: what nguirim is, why the Local Network / firewall prompt appears, the check (build time).

import { Button } from "@nguirim/web/ui/button.tsx";
import { Logo } from "@nguirim/web/ui/layout.tsx";
import { Download, ShieldCheck, Upload, Wifi } from "lucide-react";
import { Panel, ProbeCheck } from "./panel.ui.tsx";

const STEPS = [
  {
    icon: Upload,
    title: "Send",
    text: "Drop files on this window, or right-click them (turn that on in Settings). nguirim shows a three-word code to pass on.",
  },
  {
    icon: Download,
    title: "Receive",
    text: "Type the code on the other device, check what is coming, then Accept.",
  },
  {
    icon: ShieldCheck,
    title: "Private",
    text: "Only the two devices can read the data. The relay passes it on without seeing it.",
  },
];

export function OnboardingPanel() {
  return (
    <Panel id="onboarding" title="Welcome">
      <div className="space-y-6 py-2">
        <div className="space-y-3 text-center">
          <Logo className="mx-auto size-12 text-foreground" />
          <h2
            id="onboarding-title"
            tabIndex={-1}
            data-panel-focus=""
            className="text-2xl font-semibold tracking-tight outline-none"
          >
            Welcome to nguirim
          </h2>
          <p className="mx-auto max-w-sm text-sm text-muted-foreground">
            Send files, folders and text to any device with a three-word code. End-to-end encrypted,
            no account.
          </p>
        </div>
        <ol className="space-y-3">
          {STEPS.map((s) => (
            <li key={s.title} className="flex items-start gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-full border bg-muted/50">
                <s.icon aria-hidden="true" className="size-4" />
              </span>
              <div>
                <p className="text-sm font-medium">{s.title}</p>
                <p className="text-sm text-muted-foreground">{s.text}</p>
              </div>
            </li>
          ))}
        </ol>
        <div className="surface space-y-3 p-4">
          <h3 className="flex items-center gap-2 text-sm font-medium">
            <Wifi aria-hidden="true" className="size-4" /> Local network access
          </h3>
          <p className="text-sm text-muted-foreground">
            Devices on the same Wi-Fi can send directly, which is faster and skips the relay. Your
            system asks once whether nguirim may use the local network: on macOS choose{" "}
            <span className="font-medium text-foreground">Allow</span>, on Windows allow it on
            private networks. Run the check now so the question comes up here, not halfway through a
            transfer.
          </p>
          <ProbeCheck />
        </div>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button data-ui="onboarding-done" variant="ghost">
            Skip for now
          </Button>
          <Button data-ui="onboarding-done">Get started</Button>
        </div>
        <p className="text-center text-xs text-muted-foreground">
          You can run the check again in Settings.
        </p>
      </div>
    </Panel>
  );
}
