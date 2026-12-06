import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Live } from "../src/sections/Live.tsx";

test("the active-rooms figure never reads like '1 transfers in progress'", () => {
  const html = renderToStaticMarkup(Live());
  // The number is filled in at runtime, so the noun must not follow it.
  expect(html).not.toMatch(/data-stat="activeRooms"[\s\S]{0,200}?transfers in progress/);
  expect(html).toMatch(/Transfers in progress: <span data-stat="activeRooms"/);
});
