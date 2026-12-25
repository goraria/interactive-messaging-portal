"use client";

import { Chat } from "./components/chat";
import { conversations } from "./data";
import { SelectionProvider } from "./hooks/use-chat";

export function Studio() {
  return (
    <SelectionProvider>
      <Chat conversations={conversations} />
    </SelectionProvider>
  );
}
