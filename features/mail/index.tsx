"use client";

import { MailComponent } from "./components/mail";
import { mails } from "./data";
import { SelectionProvider } from "./hooks/use-mail";

export function Mail() {
  return (
    <SelectionProvider>
      <MailComponent mails={mails} />
    </SelectionProvider>
  );
}
