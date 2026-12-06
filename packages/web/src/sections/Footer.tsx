import { INSTALL_COMMAND, PROTOCOL_URL, RELEASES_URL, REPO_URL } from "../site.ts";
import { buttonVariants } from "../ui/button.tsx";
import { Brand, Command, card, container } from "../ui/layout.tsx";
import { GitHubIcon } from "./Header.tsx";

const links = [
  { href: REPO_URL, label: "GitHub" },
  { href: RELEASES_URL, label: "Releases" },
  { href: PROTOCOL_URL, label: "Protocol" },
  { href: `${REPO_URL}/issues`, label: "Report a bug" },
];

export function Footer() {
  return (
    <footer className="border-t">
      <div className={`${container} py-16`}>
        <div className={`${card} p-6 sm:p-10`}>
          <h2 className="text-2xl font-semibold tracking-tight text-balance sm:text-3xl">
            Your next file is three words away.
          </h2>
          <p className="mt-2 text-muted-foreground">
            Open the web app now, or install the CLI in one line.
          </p>
          <div className="mt-6 flex flex-col gap-3 lg:flex-row lg:items-center">
            <a href="/app/" className={buttonVariants("default", "lg")}>
              Open web app
            </a>
            <div className="min-w-0 lg:flex-1">
              <Command cmd={INSTALL_COMMAND} label="Copy install command" />
            </div>
          </div>
        </div>
        <div className="mt-12 flex flex-col gap-6 text-sm text-muted-foreground sm:flex-row sm:items-center">
          <Brand href="#top" />
          <ul className="flex flex-wrap gap-x-6 gap-y-2 sm:ml-auto">
            {links.map((l) => (
              <li key={l.label}>
                <a href={l.href} className="inline-flex items-center gap-1.5 hover:text-foreground">
                  {l.label === "GitHub" && <GitHubIcon className="size-4" />}
                  {l.label}
                </a>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </footer>
  );
}
