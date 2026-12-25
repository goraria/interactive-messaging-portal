import { createContext, useContext, useState, type ReactNode } from "react";
import { type Mail, mails } from "../data";

type Config = {
  selected: Mail["id"] | null;
};

const Selection = createContext<
  [Config, React.Dispatch<React.SetStateAction<Config>>] | null
>(null);

export function SelectionProvider({ children }: { children: ReactNode }) {
  const state = useState<Config>({ selected: mails[0]?.id ?? null });
  return <Selection.Provider value={state}>{children}</Selection.Provider>;
}

export function useMail() {
  const state = useContext(Selection);
  if (!state) throw new Error("Missing selection provider");
  return state;
}
