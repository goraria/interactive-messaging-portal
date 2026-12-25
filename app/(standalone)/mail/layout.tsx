import type { ReactNode } from "react";
import { SidebarProvider } from "@gorth-com/primitive/custom/sidebar";
import { MailSidebar } from "@/features/mail/components/mail-sidebar";

export const metadata = { title: "Mail" };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <SidebarProvider className="h-dvh min-h-0">
      <MailSidebar />
      <div className="min-w-0 flex-1 overflow-hidden">{children}</div>
    </SidebarProvider>
  );
}
