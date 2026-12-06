// Replays the hero demo (sections/Demo.tsx). The prerendered markup is the final state, so with
// reduced motion (or no JS) nothing runs and the finished transfer is shown.
const TOTAL_MB = 4.2;
const TRANSFER_MS = 1600;
const TICK_MS = 80;
/** Shown as the LAN speed in the progress line; the demo is not a benchmark. */
const DEMO_SPEED = "48.3 MB/s";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Wires the demo up; plays once it scrolls into view and on "Replay". */
export function initDemo(): void {
  const root = document.querySelector<HTMLElement>("[data-demo]");
  if (!root || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const steps = [...root.querySelectorAll<HTMLElement>("[data-step]")];
  const typed = [...root.querySelectorAll<HTMLElement>("[data-type]")];
  for (const el of typed) el.dataset.text = el.textContent ?? "";
  const bar = root.querySelector<HTMLElement>("[data-progress-bar]");
  const status = root.querySelector<HTMLElement>("[data-status]");
  const pct = root.querySelector<HTMLElement>("[data-progress-text]");
  const replay = root.querySelector<HTMLButtonElement>("[data-replay]");
  if (!bar || !status || !pct || !replay) return;

  let run = 0;
  const play = async () => {
    const id = ++run;
    // Every await checks this, so a replay cancels the older run.
    const wait = async (ms: number) => {
      await sleep(ms);
      return id === run;
    };
    const setStatus = (s: string) => {
      status.textContent = s;
    };
    const show = async (n: number) => {
      for (const el of steps) {
        if (Number(el.dataset.until) === n) el.hidden = true;
        if (Number(el.dataset.step) !== n) continue;
        el.hidden = false;
        const t = el.querySelector<HTMLElement>("[data-type]");
        if (!t) continue;
        const text = t.dataset.text ?? "";
        t.dataset.typing = "";
        for (let i = 1; i <= text.length; i++) {
          t.textContent = text.slice(0, i);
          if (!(await wait(35 + Math.random() * 45))) return false;
        }
        delete t.dataset.typing;
      }
      return id === run;
    };

    for (const el of steps) el.hidden = true;
    for (const el of typed) el.textContent = "";
    delete root.dataset.flying;
    root.dataset.playing = "";
    bar.style.width = "0%";
    setStatus("Ready");
    if (!(await wait(500)) || !(await show(0)) || !(await wait(300)) || !(await show(1))) return;
    setStatus("Waiting for receiver…");
    if (!(await wait(1100)) || !(await show(2)) || !(await wait(300)) || !(await show(3))) return;
    setStatus("Key agreed · CPace");
    if (!(await wait(700)) || !(await show(4))) return;
    root.dataset.flying = "";
    for (let t = 0; t <= TRANSFER_MS; t += TICK_MS) {
      const p = Math.round((t / TRANSFER_MS) * 100);
      bar.style.width = `${p}%`;
      setStatus(`Sending ${p}%`);
      pct.textContent = `${p}%  ${((TOTAL_MB * p) / 100).toFixed(1)} MB / ${TOTAL_MB} MB  ${DEMO_SPEED}`;
      if (!(await wait(TICK_MS))) return;
    }
    await show(5);
    delete root.dataset.flying;
    delete root.dataset.playing;
    setStatus(`Done · ${TOTAL_MB} MB`);
  };

  replay.hidden = false;
  replay.addEventListener("click", () => void play());
  const io = new IntersectionObserver(
    (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      void play();
    },
    { threshold: 0.35 },
  );
  io.observe(root);
}
