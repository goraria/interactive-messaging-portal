import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ProgressProvider } from "@gorth-com/primitive/cores/progress/react";
import { LayoutProvider } from "@gorth-com/primitive/providers/layout";
import MailLayout from "@/app/(standalone)/mail/layout";
import Mail from "@/app/(standalone)/mail/page";
import StudioLayout from "@/app/(standalone)/studio/layout";
import Studio from "@/app/(standalone)/studio/page";

it.each([
  [MailLayout, Mail, "New email", "Loading mail..."],
  [StudioLayout, Studio, "Studio Chat", "Pinned"],
] as const)("renders the standalone sidebar and page %#", (Layout, Page, title, content) => {
  const screen = createElement(Layout, null, createElement(Page));
  const html = renderToStaticMarkup(
    createElement(ProgressProvider, null, createElement(LayoutProvider, null, screen)),
  );
  expect(html).toContain(title);
  expect(html).toContain(content);
});
