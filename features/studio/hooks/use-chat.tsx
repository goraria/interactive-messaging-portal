import { createContext, useContext, useState, type ReactNode } from "react";
import { type Conversation, conversations } from "../data";

type Config = {
  selected: Conversation["id"] | null;
};

const Selection = createContext<
  [Config, React.Dispatch<React.SetStateAction<Config>>] | null
>(null);

export function SelectionProvider({ children }: { children: ReactNode }) {
  const state = useState<Config>({ selected: conversations[0].id });
  return <Selection.Provider value={state}>{children}</Selection.Provider>;
}

export function useChat() {
  const state = useContext(Selection);
  if (!state) throw new Error("Missing selection provider");
  return state;
}
