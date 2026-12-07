// Send half of /app: pick → code → waiting → verified → transferring → done (build time only).
// `desktop` renders the desktop app's variant (native pickers, no share sheet); the default is the web.
import { PAIRING_TTL_S } from "@nguirim/shared";
import {
  Copy,
  File,
  FileArchive,
  FileAudio,
  FileImage,
  FileText,
  FileVideo,
  Folder,
  FolderOpen,
  Loader2,
  Send,
  Share2,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert.tsx";
import { Button, buttonVariants } from "../ui/button.tsx";
import { Kbd, Separator, Skeleton } from "../ui/display.tsx";
import { Label, Textarea } from "../ui/input.tsx";
import type { FileKind } from "./files.summary.ts";
import { Actions, DoneSummary, ErrorBody, TransferBlock, View } from "./screens.ui.tsx";

const STEPS = ["Code", "Waiting", "Verified", "Transfer", "Done"] as const;
const steps = (current: number) => ({ labels: STEPS, current });
const minutes = Math.round(PAIRING_TTL_S / 60);
const pickLabel = `${buttonVariants("outline")} peer-focus-visible:border-ring peer-focus-visible:ring-[3px] peer-focus-visible:ring-ring/50`;

const KIND_ICONS: [FileKind, typeof File][] = [
  ["image", FileImage],
  ["video", FileVideo],
  ["audio", FileAudio],
  ["archive", FileArchive],
  ["text", FileText],
  ["file", File],
];

/** Row template for the picked-files list; files.list.view clones it (desktop adds a folder icon). */
function FileRowTemplate({ desktop }: { desktop: boolean }) {
  return (
    <template data-file-row="">
      <li className="flex items-center gap-3 px-3 py-2">
        {(desktop ? [...KIND_ICONS, ["dir", Folder] as const] : KIND_ICONS).map(([kind, Icon]) => (
          <Icon
            key={kind}
            data-kind={kind}
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground"
          />
        ))}
        <span data-name="" className="min-w-0 flex-1 truncate text-sm" />
        <span data-size="" className="shrink-0 text-xs text-muted-foreground tabular-nums" />
        <button
          type="button"
          data-remove=""
          className={`${buttonVariants("ghost", "icon-sm")} -my-1 text-muted-foreground`}
        >
          <X aria-hidden="true" />
        </button>
      </li>
    </template>
  );
}

/** Web: hidden file inputs styled as buttons. Desktop: buttons that open the native dialogs. */
const Pickers = ({ desktop }: { desktop: boolean }) => (
  <div className="flex flex-wrap justify-center gap-2">
    {desktop ? (
      <>
        <Button action="pick-files" variant="outline">
          <File aria-hidden="true" /> Choose files
        </Button>
        <Button action="pick-folder" variant="outline">
          <FolderOpen aria-hidden="true" /> Choose folder
        </Button>
      </>
    ) : (
      <>
        <input id="pick-files" type="file" multiple className="peer sr-only" />
        <label htmlFor="pick-files" className={pickLabel}>
          <File aria-hidden="true" /> Choose files
        </label>
        <input id="pick-folder" type="file" className="peer sr-only" {...{ webkitdirectory: "" }} />
        <label htmlFor="pick-folder" className={pickLabel}>
          <FolderOpen aria-hidden="true" /> Choose folder
        </label>
      </>
    )}
  </div>
);

/** "⌘" on macOS, "Ctrl" elsewhere: the desktop app fills `data-text="mod"` at start. */
const Mod = () => (
  <Kbd>
    <span data-text="mod">⌘</span>
  </Kbd>
);

function SendIdle({ desktop }: { desktop: boolean }) {
  return (
    <View
      id="send-idle"
      title="Send"
      description="Files, a folder or text. The receiver needs only the code."
      initial
    >
      <div
        data-dropzone=""
        className="flex flex-col items-center gap-4 rounded-lg border border-dashed px-4 py-8 text-center transition-colors data-[over]:border-primary data-[over]:bg-accent"
      >
        <span className="grid size-12 place-items-center rounded-full border bg-muted/50">
          <Upload aria-hidden="true" className="size-5" />
        </span>
        <div>
          <p className="font-medium">Drop files or a folder anywhere</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {desktop ? (
              <>
                or press <Mod /> <Kbd>O</Kbd> for files, <Mod /> <Kbd>⇧</Kbd> <Kbd>O</Kbd> for a
                folder
              </>
            ) : (
              <>
                or paste with <Kbd>Ctrl</Kbd> <Kbd>V</Kbd> / <Kbd>⌘</Kbd> <Kbd>V</Kbd>
              </>
            )}
          </p>
        </div>
        <Pickers desktop={desktop} />
      </div>
      <div data-show="picked" hidden className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm">
            <span className="font-medium">Ready to send</span>{" "}
            <span data-text="picked" className="text-muted-foreground" />
          </p>
          <Button action="clear" variant="ghost" size="sm">
            Clear
          </Button>
        </div>
        <ul
          data-file-list=""
          aria-label="Files to send"
          className="max-h-60 divide-y overflow-y-auto rounded-lg border"
        />
        <FileRowTemplate desktop={desktop} />
        <Button action="send-files" data-show="picked" hidden className="w-full">
          <Send aria-hidden="true" /> Send
        </Button>
      </div>
      <div className="flex items-center gap-3 text-xs text-muted-foreground uppercase">
        <Separator className="flex-1" />
        or send text
        <Separator className="flex-1" />
      </div>
      <div className="space-y-2">
        <Label htmlFor="send-text">Text</Label>
        <Textarea
          id="send-text"
          rows={3}
          placeholder="A note, a link, a token…"
          aria-describedby="char-count"
        />
        <div className="flex items-center justify-between gap-3">
          <span id="char-count" data-text="char-count" className="text-xs text-muted-foreground">
            0 characters
          </span>
          <Button action="send-text" variant="secondary">
            Send text
          </Button>
        </div>
      </div>
    </View>
  );
}

/** The big code with its copy button. */
const CodeBox = () => (
  <div className="rounded-lg border bg-muted/50 p-4 text-center">
    <output
      data-text="code"
      aria-label="Code"
      className="block font-mono text-2xl font-semibold tracking-tight break-words sm:text-3xl"
    />
    <Button action="copy-code" variant="outline" size="sm" className="mt-3">
      <Copy aria-hidden="true" /> Copy code
    </Button>
  </div>
);

/** "Or send the link": the link with a copy button and the terminal command. */
const LinkBlock = ({ className, terminal }: { className: string; terminal: string }) => (
  <div className={className}>
    <p className="text-sm font-medium">Or send the link</p>
    <div className="flex items-center gap-2 rounded-md border py-1 pr-1 pl-3">
      <code data-text="link" className="min-w-0 flex-1 truncate font-mono text-xs" />
      <Button action="copy-link" variant="ghost" size="sm">
        <Copy aria-hidden="true" /> Copy
      </Button>
    </div>
    <p className="text-xs text-muted-foreground">
      {terminal} <code data-text="cli-cmd" className="font-mono text-foreground" />
    </p>
  </div>
);
const Qr = ({ className }: { className: string }) => (
  <svg data-qr="" role="img" aria-label="QR code with the link" className={className} />
);

/** Desktop: code, then QR and link in one row that hides for offline codes (no relay link). */
const DesktopShare = () => (
  <>
    <CodeBox />
    <div data-show="share-link" hidden className="flex items-center gap-4 rounded-lg border p-3">
      <span className="shrink-0 rounded-md border bg-white p-1.5">
        <Qr className="size-24" />
      </span>
      <LinkBlock
        className="min-w-0 flex-1 space-y-2"
        terminal="Scan with a phone camera, or on a terminal:"
      />
    </div>
  </>
);

const WebShare = () => (
  <div className="grid gap-5 sm:grid-cols-[1fr_auto] sm:items-start">
    <div className="min-w-0 space-y-4">
      <CodeBox />
      <LinkBlock className="space-y-2" terminal="On a terminal:" />
    </div>
    <figure className="flex flex-col items-center gap-2">
      <span className="rounded-lg border bg-white p-2">
        <Qr className="size-40" />
      </span>
      <figcaption className="text-xs text-muted-foreground">Scan with a phone camera</figcaption>
    </figure>
  </div>
);

function SendWaiting({ desktop }: { desktop: boolean }) {
  return (
    <View
      id="send-waiting"
      title="Share this code"
      description={`Give it to the receiver. It works once and expires in ${minutes} minutes.`}
      steps={steps(1)}
    >
      {desktop ? <DesktopShare /> : <WebShare />}
      <p className="flex items-center gap-2 text-sm text-muted-foreground" aria-live="polite">
        <span aria-hidden="true" className="live-dot" />
        Waiting for the receiver. Keep {desktop ? "nguirim" : "this tab"} open until the transfer is
        done.
      </p>
      <Actions>
        <Button action="cancel" variant="ghost">
          Cancel
        </Button>
        {!desktop && (
          <Button action="share" data-show="share" hidden variant="outline">
            <Share2 aria-hidden="true" /> Share
          </Button>
        )}
      </Actions>
    </View>
  );
}

const CancelRow = ({ variant }: { variant: "ghost" | "outline" }) => (
  <Actions>
    <Button action="cancel" variant={variant}>
      Cancel
    </Button>
  </Actions>
);

/** Every Send screen; `desktop` switches to the desktop app's variant. */
export function SendScreens({ desktop = false }: { desktop?: boolean } = {}) {
  return (
    <>
      <SendIdle desktop={desktop} />
      <View id="send-creating" title="Creating your code" steps={steps(0)}>
        <div className="space-y-3 rounded-lg border bg-muted/50 p-4">
          <Skeleton className="mx-auto h-8 w-56 max-w-full" />
          <p data-text="creating" className="text-center text-sm text-muted-foreground" />
        </div>
        <CancelRow variant="ghost" />
      </View>
      <SendWaiting desktop={desktop} />
      <View id="send-connected" title="Connected" steps={steps(2)}>
        <Alert>
          <ShieldCheck aria-hidden="true" />
          <AlertTitle>Verified, end-to-end encrypted</AlertTitle>
          <AlertDescription>
            The code matched on both sides. Nobody else, not even the relay, can read the data.
          </AlertDescription>
        </Alert>
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 aria-hidden="true" className="size-4 animate-spin" />
          <span data-text="connected" />
        </p>
        <CancelRow variant="ghost" />
      </View>
      <View id="send-sending" title="Sending" steps={steps(3)}>
        <TransferBlock id="send" />
        <CancelRow variant="outline" />
      </View>
      <View id="send-done" title="Sent" steps={steps(STEPS.length)}>
        <DoneSummary prefix="send" />
        <Actions>
          <Button action="restart">Send another</Button>
        </Actions>
      </View>
      <View id="send-error" title="Something went wrong">
        <ErrorBody k="send-error" title="Couldn't send" action="restart" label="Start again" />
      </View>
    </>
  );
}
