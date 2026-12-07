// Settings: download folder, offline beta, launch at login, Finder action, local network, relay (build time).

import { DEFAULT_RELAY } from "@nguirim/web/site.ts";
import { Badge } from "@nguirim/web/ui/badge.tsx";
import { Button } from "@nguirim/web/ui/button.tsx";
import { Input, Label } from "@nguirim/web/ui/input.tsx";
import { ChevronDown, FolderOpen } from "lucide-react";
import pkg from "../package.json";
import { Group, Panel, ProbeCheck, SwitchRow } from "./panel.ui.tsx";

export function SettingsPanel() {
  return (
    <Panel id="settings" title="Settings" back>
      <Group title="Receiving">
        <div className="space-y-2 px-4 py-3">
          <p className="text-sm font-medium">Save received files to</p>
          <div className="flex items-center gap-2">
            <FolderOpen aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <span data-text="download-dir" className="min-w-0 flex-1 truncate font-mono text-xs">
              Downloads
            </span>
            <Button
              data-ui="download-reset"
              data-show="download-custom"
              hidden
              variant="ghost"
              size="sm"
            >
              Use Downloads
            </Button>
            <Button data-ui="download-change" variant="outline" size="sm">
              Change…
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Several files or a folder land in a new subfolder, like the command line does.
          </p>
        </div>
      </Group>
      <Group title="Transfers">
        <SwitchRow
          id="offline"
          label={
            <>
              Offline transfers on the local network <Badge variant="outline">Beta</Badge>
            </>
          }
        >
          Beta: when the relay can't be reached, send and receive with the same three-word code
          directly over your Wi-Fi, still end-to-end encrypted. Both devices need nguirim with this
          turned on and must be on the same network. Off by default while it is being tested.
        </SwitchRow>
      </Group>
      <Group title="System">
        <SwitchRow id="launchAtLogin" label="Launch at login">
          Start nguirim quietly in the menu bar or tray when you log in, ready to receive.
        </SwitchRow>
        <SwitchRow
          id="finderAction"
          label={<span data-text="finder-label">Send with nguirim in Finder</span>}
        >
          Adds “Send with nguirim” when you right-click files (Quick Actions on a Mac). It only
          fills in the Send list; nothing is sent until you press Send. On a Mac, if it does not
          show up, tick it under System Settings → Keyboard → Keyboard Shortcuts → Services → Files
          and Folders, or use Open With → nguirim.
        </SwitchRow>
      </Group>
      <Group title="Local network">
        <ProbeCheck bare />
      </Group>
      <details className="group surface">
        <summary className="flex cursor-pointer items-center justify-between rounded-xl px-4 py-3 text-sm font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
          Advanced
          <ChevronDown
            aria-hidden="true"
            className="accordion-icon size-4 text-muted-foreground transition-transform"
          />
        </summary>
        <div className="space-y-2 border-t px-4 py-3">
          <Label htmlFor="relay-url">Relay server</Label>
          <div className="flex gap-2">
            <Input
              id="relay-url"
              type="url"
              spellCheck={false}
              autoComplete="off"
              placeholder={DEFAULT_RELAY}
              aria-describedby="relay-hint"
              className="h-9 font-mono"
            />
            <Button data-ui="relay-save" variant="secondary">
              Save
            </Button>
          </div>
          <p
            id="relay-hint"
            data-text="relay-hint"
            data-tone="muted"
            aria-live="polite"
            className="text-xs text-muted-foreground data-[tone=error]:text-destructive"
          >
            Leave empty for the default relay. Both devices must use the same relay.
          </p>
        </div>
      </details>
      <div className="flex items-center justify-between gap-3 px-1 text-xs text-muted-foreground">
        <span>nguirim {pkg.version}</span>
        <Button data-ui="onboarding" variant="link" size="sm" className="h-auto px-0 text-xs">
          Show the welcome again
        </Button>
      </div>
    </Panel>
  );
}
