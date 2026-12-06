import { CheatSheet } from "./sections/CheatSheet.tsx";
import { Faq } from "./sections/Faq.tsx";
import { Features } from "./sections/Features.tsx";
import { Footer } from "./sections/Footer.tsx";
import { Header } from "./sections/Header.tsx";
import { Hero } from "./sections/Hero.tsx";
import { HowItWorks } from "./sections/HowItWorks.tsx";
import { Install } from "./sections/Install.tsx";
import { Live } from "./sections/Live.tsx";
import { Security } from "./sections/Security.tsx";

/** The whole landing page; rendered once at build time, never hydrated. */
export function Landing() {
  return (
    <>
      <Header />
      <main id="main" tabIndex={-1}>
        <Hero />
        <Install />
        <HowItWorks />
        <Security />
        <Live />
        <Features />
        <CheatSheet />
        <Faq />
      </main>
      <Footer />
      <p id="copy-status" className="sr-only" aria-live="polite" />
    </>
  );
}
