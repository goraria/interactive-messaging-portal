import { ServiceHealth } from "@/components/service-health";
import NotificationSettings from "@/features/notification-settings";

export const metadata = { title: "Notification settings" };

export default function Page() {
  return (
    <section className="flex min-w-0 flex-col gap-6">
      <NotificationSettings />
      <ServiceHealth service="notify" />
    </section>
  );
}
