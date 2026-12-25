"use client";

import {
  Ellipsis,
  RotateCcw,
  Search,
  SlidersHorizontal,
} from "@gorth-com/primitive/cores/lucide";

import { Button } from "@gorth-com/primitive/custom/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@gorth-com/primitive/custom/input-group";
import { Separator } from "@gorth-com/primitive/custom/separator";
import { SidebarTrigger } from "@gorth-com/primitive/custom/sidebar";

import type { Mail } from "../data";
import { MailList } from "./mail-list";

interface MailInboxProps {
  mails: Mail[];
  onSelectMail?: (mail: Mail) => void;
}

export function MailInbox({ mails, onSelectMail }: MailInboxProps) {
  const pinnedMails = mails.filter((mail) => mail.isPinned);
  const unpinnedMails = mails.filter((mail) => !mail.isPinned);

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 pt-3">
      <div className="flex items-center justify-between gap-4 px-2">
        <div className="flex items-center">
          <SidebarTrigger />
          <Separator
            orientation="vertical"
            className="mr-2 ml-1 h-4 data-vertical:self-center"
          />
          <h1 className="text-xl leading-none font-medium">Inbox</h1>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="icon" aria-label="Filter inbox">
            <SlidersHorizontal />
          </Button>
          <Button variant="ghost" size="icon" aria-label="Refresh inbox">
            <RotateCcw />
          </Button>
          <Button variant="ghost" size="icon" aria-label="More inbox actions">
            <Ellipsis />
          </Button>
        </div>
      </div>

      <div className="px-2">
        <Separator />
      </div>

      <div className="px-2">
        <InputGroup className="h-7 w-full rounded-md">
          <InputGroupInput className="h-7" placeholder="Search..." />
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
        </InputGroup>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-1.5">
        <MailList
          groups={[
            {
              id: "pinned",
              title: "Pinned",
              items: pinnedMails,
            },
            {
              id: "inbox",
              title: "Inbox",
              items: unpinnedMails,
            },
          ]}
          onSelectMail={onSelectMail}
        />
      </div>
    </div>
  );
}
