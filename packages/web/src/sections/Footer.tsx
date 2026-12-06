import { INSTALL_COMMAND, PROTOCOL_URL, RELEASES_URL, REPO_URL } from "../site.ts";
import { Command, container, Logo } from "../ui.tsx";
import { GitHubIcon } from "./Header.tsx";

const links = [
  { href: REPO_URL, label: "GitHub" },
  { href: RELEASES_URL, label: "Releases" },
  { href: PROTOCOL_URL, label: "Protocol" },
  { href: `${REPO_URL}/issues`, label: "Report a bug" },
];

export function Footer() {
  return (
    <footer className="border-t border-line">
      <div className={`${container} py-16`}>
        <div className="rounded-3xl bg-term p-8 text-term-fg ring-1 ring-white/10 sm:p-12">
          <h2 className="text-3xl font-bold tracking-tight text-balance sm:text-4xl">
            Your next file is three words away.
          </h2>
          <div className="mt-6 max-w-2xl">
            <Command cmd={INSTALL_COMMAND} label="Copy install command" />
          </div>
        </div>
        <div className="mt-12 flex flex-col gap-6 text-sm text-muted sm:flex-row sm:items-center">
          <span className="flex items-center gap-2 font-semibold text-fg">
            <Logo className="size-6" /> nguirim
          </span>
          <ul className="flex flex-wrap gap-x-6 gap-y-2 sm:ml-auto">
            {links.map((l) => (
              <li key={l.label}>
                <a href={l.href} className="inline-flex items-center gap-1.5 hover:text-fg">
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
