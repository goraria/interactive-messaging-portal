import { ServiceHealth } from "@/components/service-health";
import Link from "next/link";
import { Button } from "@gorth-com/primitive/custom/button";

export const metadata = { title: "Billing settings" };

export default function Page() {
  return (
    <section className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">Billing</h1>
        <Button variant="outline" nativeButton={false} render={<Link href="/billing" />}>
          Manage subscription
        </Button>
      </div>
      <ServiceHealth service="billing" />
    </section>
  );
}
