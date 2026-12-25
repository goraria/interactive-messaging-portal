import type { ReactNode } from "react";
import { SidebarProvider } from "@gorth-com/primitive/custom/sidebar";
import { ChatHeader } from "@/features/studio/components/chat-header";
import { ChatSidebar } from "@/features/studio/components/chat-sidebar";

export const metadata = { title: "Studio Chat" };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <SidebarProvider className="flex flex-col [--header-height:calc(--spacing(14))]">
      <ChatHeader />
      <div className="flex min-h-0 flex-1">
        <ChatSidebar />
        {children}
      </div>
    </SidebarProvider>
  );
}
