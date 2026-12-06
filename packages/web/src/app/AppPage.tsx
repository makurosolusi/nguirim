import type { ReactNode } from "react";
import { container, Logo } from "../ui.tsx";
import type { ViewState } from "./view.ts";

const btn =
  "inline-flex cursor-pointer items-center justify-center rounded-xl bg-accent px-5 py-2.5 font-medium text-bg transition-opacity hover:opacity-90";
const btnGhost =
  "inline-flex cursor-pointer items-center justify-center rounded-xl border border-line px-5 py-2.5 font-medium transition-colors hover:bg-soft";
const field = "w-full rounded-xl border border-line bg-card px-4 py-3 font-mono text-lg";
const panel = "rounded-2xl border border-line bg-card p-6 sm:p-8";

function Button({
  action,
  ghost,
  children,
}: {
  action: string;
  ghost?: boolean;
  children: string;
}) {
  return (
    <button type="button" data-action={action} className={ghost ? btnGhost : btn}>
      {children}
    </button>
  );
}

/** One screen of the state machine; only `initial` is visible in the prerendered HTML. */
function View(props: { id: ViewState; title: string; initial?: boolean; children?: ReactNode }) {
  return (
    <section
      data-view={props.id}
      aria-labelledby={`${props.id}-title`}
      hidden={!props.initial}
      className={`${panel} space-y-5`}
    >
      <h2 id={`${props.id}-title`} tabIndex={-1} data-focus="" className="text-2xl font-bold">
        {props.title}
      </h2>
      {props.children}
    </section>
  );
}

const Text = ({ k, className }: { k: string; className?: string }) => (
  <p data-text={k} className={className} />
);
const ErrorText = ({ k }: { k: string }) => <p role="alert" data-text={k} className="text-lg" />;
const Row = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-wrap gap-3">{children}</div>
);

function SendScreens() {
  return (
    <>
      <View id="send-idle" title="Send" initial>
        <div
          data-dropzone=""
          className="rounded-2xl border-2 border-dashed border-line p-8 text-center data-[over]:border-accent data-[over]:bg-accent-soft"
        >
          <p className="mb-4 text-muted">Drop files or a folder here</p>
          <Row>
            <input id="pick-files" type="file" multiple className="peer sr-only" />
            <label htmlFor="pick-files" className={`${btnGhost} peer-focus-visible:outline-2`}>
              Choose files
            </label>
            <input
              id="pick-folder"
              type="file"
              className="peer sr-only"
              {...{ webkitdirectory: "" }}
            />
            <label htmlFor="pick-folder" className={`${btnGhost} peer-focus-visible:outline-2`}>
              Choose folder
            </label>
          </Row>
        </div>
        <p data-text="picked" data-show="picked" hidden className="text-muted" />
        <Row>
          <button type="button" data-action="send-files" data-show="picked" hidden className={btn}>
            Send
          </button>
        </Row>
        <div>
          <label htmlFor="send-text" className="mb-2 block font-medium">
            Or type or paste text
          </label>
          <textarea id="send-text" rows={3} className={`${field} font-sans text-base`} />
        </div>
        <Button action="send-text">Send text</Button>
      </View>
      <View id="send-creating" title="Creating your code">
        <Text k="creating" className="text-muted" />
        <Button action="cancel" ghost>
          Cancel
        </Button>
      </View>
      <View id="send-waiting" title="Share this code">
        <output data-text="code" className="block font-mono text-3xl font-bold break-words" />
        <p className="text-muted">
          Or open this link: <code data-text="link" className="break-all" />
        </p>
        <svg data-qr="" role="img" aria-label="QR code with the link" className="qr size-48" />
        <Row>
          <button type="button" data-action="share" data-show="share" hidden className={btn}>
            Share
          </button>
          <Button action="copy-link" ghost>
            Copy link
          </Button>
          <Button action="cancel" ghost>
            Cancel
          </Button>
        </Row>
        <p className="text-muted">Keep this tab open until the transfer is done.</p>
      </View>
      <View id="send-connected" title="Connected">
        <Text k="connected" className="text-muted" />
        <Button action="cancel" ghost>
          Cancel
        </Button>
      </View>
      <View id="send-sending" title="Sending">
        <ProgressBlock />
        <Button action="cancel" ghost>
          Cancel
        </Button>
      </View>
      <View id="send-done" title="Sent">
        <Text k="send-done" className="text-lg" />
        <Button action="restart">Send more</Button>
      </View>
      <View id="send-error" title="Something went wrong">
        <ErrorText k="send-error" />
        <Button action="restart">Start again</Button>
      </View>
    </>
  );
}

function ProgressBlock() {
  return (
    <div className="space-y-3">
      <progress data-progress="" max={1} aria-label="Transfer progress" className="w-full" />
      <p className="flex items-center gap-3 text-muted">
        <span data-text="progress-text" />
        <span
          data-text="transport"
          className="rounded-full border border-line px-2.5 py-0.5 text-xs font-medium uppercase"
        />
      </p>
    </div>
  );
}

function ReceiveScreens() {
  return (
    <>
      <View id="receive-idle" title="Receive">
        <div>
          <label htmlFor="code-input" className="mb-2 block font-medium">
            Enter the code
          </label>
          <input
            id="code-input"
            type="text"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="three-word-code"
            className={field}
          />
        </div>
        <Button action="receive">Receive</Button>
      </View>
      <View id="receive-joining" title="Joining">
        <Text k="joining" className="text-muted" />
        <Button action="cancel" ghost>
          Cancel
        </Button>
      </View>
      <View id="receive-text" title="Text received">
        <pre
          data-text="received-text"
          className="max-h-96 overflow-auto rounded-xl bg-soft p-4 font-mono text-sm whitespace-pre-wrap"
        />
        <Row>
          <Button action="copy-text">Copy</Button>
          <Button action="restart" ghost>
            Receive more
          </Button>
        </Row>
      </View>
      <View id="receive-offer" title="Incoming files">
        <p data-text="offer" className="text-lg" />
        <Row>
          <Button action="save">Save</Button>
          <Button action="decline" ghost>
            Decline
          </Button>
        </Row>
      </View>
      <View id="receive-receiving" title="Receiving">
        <ProgressBlock />
        <Button action="cancel" ghost>
          Cancel
        </Button>
      </View>
      <View id="receive-done" title="Received">
        <Text k="receive-done" className="text-lg" />
        <Button action="restart">Receive more</Button>
      </View>
      <View id="receive-error" title="Something went wrong">
        <ErrorText k="receive-error" />
        <Button action="restart">Start again</Button>
      </View>
    </>
  );
}

/** The whole app page: every state prerendered, only "send-idle" visible; src/app/view.ts toggles them. */
export function AppPage() {
  return (
    <>
      <header className="border-b border-line/70">
        <nav aria-label="Main" className={`${container} flex h-16 items-center gap-6`}>
          <a href="/" className="flex items-center gap-2.5 font-semibold tracking-tight">
            <Logo className="size-7 text-fg" />
            <span className="text-lg">nguirim</span>
          </a>
          <div className="ml-auto inline-flex gap-1 rounded-xl border border-line bg-soft p-1">
            {(["send", "receive"] as const).map((m) => (
              <button
                key={m}
                type="button"
                data-mode={m}
                aria-pressed={m === "send"}
                className="cursor-pointer rounded-lg px-4 py-1.5 text-sm font-medium text-muted capitalize aria-pressed:bg-card aria-pressed:text-fg aria-pressed:shadow-sm"
              >
                {m}
              </button>
            ))}
          </div>
        </nav>
      </header>
      <main id="main" tabIndex={-1} className={`${container} max-w-xl py-10`}>
        <h1 className="sr-only">nguirim: send or receive files and text</h1>
        <p role="alert" data-text="unsupported" data-show="unsupported" hidden className={panel} />
        <noscript>
          <p className={panel}>nguirim needs JavaScript to send and receive in the browser.</p>
        </noscript>
        <div data-app="" className="space-y-6">
          <SendScreens />
          <ReceiveScreens />
        </div>
        <p role="status" aria-live="polite" data-text="status" className="sr-only" />
      </main>
    </>
  );
}
