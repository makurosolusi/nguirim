// Receive half of /app: code → verify → offer → receiving → done, or text (build time only).
import { PAIRING_TTL_S } from "@nguirim/shared";
import { Copy, Download, FileStack, Loader2, ShieldCheck } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert.tsx";
import { Button } from "../ui/button.tsx";
import { Input, Label } from "../ui/input.tsx";
import { HINT_EMPTY } from "./code.hint.ts";
import { Actions, DoneSummary, ErrorBody, TransferBlock, View } from "./screens.ui.tsx";

const STEPS = ["Code", "Verified", "Review", "Receive", "Done"] as const;
const steps = (current: number) => ({ labels: STEPS, current });

function ReceiveIdle() {
  return (
    <View
      id="receive-idle"
      title="Receive"
      description="Type the three-word code shown on the sending device."
    >
      <div className="space-y-2">
        <Label htmlFor="code-input">Code</Label>
        <Input
          id="code-input"
          type="text"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          placeholder="sapi-kuda-kerbau"
          aria-describedby="code-hint"
          className="h-11 font-mono text-lg md:text-lg"
        />
        <p
          id="code-hint"
          data-text="code-hint"
          data-tone="muted"
          aria-live="polite"
          className="text-sm text-muted-foreground data-[tone=error]:text-destructive data-[tone=info]:text-foreground data-[tone=ok]:text-success"
        >
          {HINT_EMPTY}
        </p>
      </div>
      <Button action="receive" className="w-full">
        <Download aria-hidden="true" /> Receive
      </Button>
      <p className="text-sm text-muted-foreground">
        No code yet? On the other device open this page and choose Send, or run{" "}
        <code className="font-mono text-foreground">nguirim send</code>. Codes work once and expire
        after {Math.round(PAIRING_TTL_S / 60)} minutes. Nothing is saved until you press Save.
      </p>
    </View>
  );
}

/** Every Receive screen. */
export function ReceiveScreens() {
  return (
    <>
      <ReceiveIdle />
      <View id="receive-joining" title="Joining" steps={steps(1)}>
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 aria-hidden="true" className="size-4 animate-spin" />
          <span data-text="joining" />
        </p>
        <Actions>
          <Button action="cancel" variant="ghost">
            Cancel
          </Button>
        </Actions>
      </View>
      <View id="receive-text" title="Text received">
        <pre
          data-text="received-text"
          className="max-h-96 overflow-auto rounded-lg border bg-muted/50 p-4 font-mono text-sm whitespace-pre-wrap break-words"
        />
        <p data-text="received-count" className="text-xs text-muted-foreground" />
        <Actions>
          <Button action="restart" variant="ghost">
            Receive more
          </Button>
          <Button action="copy-text">
            <Copy aria-hidden="true" /> Copy text
          </Button>
        </Actions>
      </View>
      <View
        id="receive-offer"
        title="Incoming files"
        description="Check what is coming, then save or decline."
        steps={steps(2)}
      >
        <Alert>
          <ShieldCheck aria-hidden="true" />
          <AlertTitle>Verified, end-to-end encrypted</AlertTitle>
          <AlertDescription>The code matched; only you can open these files.</AlertDescription>
        </Alert>
        <div className="flex items-center gap-3 rounded-lg border p-4">
          <span className="grid size-10 shrink-0 place-items-center rounded-lg border bg-muted/50">
            <FileStack aria-hidden="true" className="size-5" />
          </span>
          <div className="min-w-0">
            <p data-text="offer" className="font-medium break-all" />
            <p data-text="offer-meta" className="text-sm text-muted-foreground" />
          </div>
        </div>
        <Actions>
          <Button action="decline" variant="outline">
            Decline
          </Button>
          <Button action="save">
            <Download aria-hidden="true" /> Save
          </Button>
        </Actions>
      </View>
      <View id="receive-receiving" title="Receiving" steps={steps(3)}>
        <TransferBlock id="receive" />
        <Actions>
          <Button action="cancel" variant="outline">
            Cancel
          </Button>
        </Actions>
      </View>
      <View id="receive-done" title="Received" steps={steps(STEPS.length)}>
        <DoneSummary prefix="receive" />
        <Actions>
          <Button action="restart">Receive more</Button>
        </Actions>
      </View>
      <View id="receive-error" title="Something went wrong">
        <ErrorBody k="receive-error" title="Couldn't receive" action="restart" label="Try again" />
      </View>
    </>
  );
}
