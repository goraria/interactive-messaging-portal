"use client";

import * as React from "react";

import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from "@gorth-com/primitive/custom/drawer";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@gorth-com/primitive/custom/resizable";
import { useSidebar } from "@gorth-com/primitive/custom/sidebar";

import type { Mail } from "../data";
import { MailInbox } from "./mail-inbox";
import {
  DEFAULT_MAIL_LAYOUT,
  MAIL_DETAIL_PANEL_ID,
  MAIL_LAYOUT_STORAGE_KEY,
  MAIL_LIST_PANEL_ID,
} from "../data/mail-layout-config";
import { MailView } from "./mail-view";
import { useMail } from "../hooks/use-mail";

interface MailProps {
  mails: Mail[];
  defaultLayout?: number[];
}

const subscribe = () => () => {};
export function MailComponent({
  mails,
  defaultLayout = [...DEFAULT_MAIL_LAYOUT],
}: MailProps) {
  const { isMobile } = useSidebar();
  const mounted = React.useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  return !mounted ? (
    <div role="status">Loading mail...</div>
  ) : isMobile ? (
    <MailMobileLayout mails={mails} />
  ) : (
    <MailDesktopLayout mails={mails} defaultLayout={defaultLayout} />
  );
}
function MailMobileLayout({ mails }: Pick<MailProps, "mails">) {
  const [mail] = useMail();
  const [isMailOpen, setIsMailOpen] = React.useState(false);
  const selectedMail = mails.find((item) => item.id === mail.selected) || null;

  return (
    <>
      <MailInbox mails={mails} onSelectMail={() => setIsMailOpen(true)} />

      <Drawer open={isMailOpen} onOpenChange={setIsMailOpen}>
        <DrawerContent>
          <DrawerTitle className="sr-only">Mail message</DrawerTitle>
          <DrawerDescription className="sr-only">
            Read the selected email message
          </DrawerDescription>
          <MailView mail={selectedMail} onClose={() => setIsMailOpen(false)} />
        </DrawerContent>
      </Drawer>
    </>
  );
}

function MailDesktopLayout({
  mails,
  defaultLayout = [...DEFAULT_MAIL_LAYOUT],
}: MailProps) {
  const [mail] = useMail();

  const [layout] = React.useState(() => {
    try {
      const sizes = JSON.parse(
        localStorage.getItem(MAIL_LAYOUT_STORAGE_KEY) ?? "null",
      );
      if (
        Array.isArray(sizes) &&
        sizes.length === 2 &&
        sizes.every((n) => Number.isFinite(n) && n > 0 && n < 100)
      )
        return sizes;
    } catch {
      /* Storage is optional. */
    }
    return defaultLayout;
  });
  return (
    <ResizablePanelGroup
      orientation="horizontal"
      onLayoutChanged={(layout) => {
        const sizes = [
          layout[MAIL_LIST_PANEL_ID],
          layout[MAIL_DETAIL_PANEL_ID],
        ];
        try {
          localStorage.setItem(MAIL_LAYOUT_STORAGE_KEY, JSON.stringify(sizes));
        } catch {
          /* Layout remains usable without storage. */
        }
      }}
      className="h-full"
    >
      <ResizablePanel
        id={MAIL_LIST_PANEL_ID}
        defaultSize={`${layout[0]}%`}
        minSize="30%"
        className="min-h-0"
      >
        <MailInbox mails={mails} />
      </ResizablePanel>
      <ResizableHandle withHandle />
      <ResizablePanel
        id={MAIL_DETAIL_PANEL_ID}
        defaultSize={`${layout[1]}%`}
        minSize="30%"
        className="min-h-0"
      >
        <MailView
          mail={mails.find((item) => item.id === mail.selected) || null}
        />
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}
