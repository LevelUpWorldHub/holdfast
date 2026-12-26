import { redirect } from "next/navigation";
import { Navbar } from "@/components/Navbar";
import { SettingsClient } from "@/components/SettingsClient";
import { getCurrentUser } from "@/lib/auth";
import { getBillingMode } from "@/lib/billing";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const billingMode = getBillingMode();

  return (
    <div className="min-h-screen bg-[#05070a] text-slate-100">
      <Navbar
        user={{ email: user.email, name: user.name, isAdmin: user.isAdmin }}
        billingMode={billingMode}
      />
      <main className="mx-auto max-w-5xl px-4 py-10">
        <h1 className="mb-6 text-2xl font-bold text-white">Account & Billing Settings</h1>
        <SettingsClient
          email={user.email}
          initialName={user.name}
          initialOrgName={user.orgName || ""}
          role={user.role}
          plan={user.subscription.plan}
          status={user.subscription.status}
          isTest={user.subscription.is_test}
          billingMode={billingMode}
          plantSeats={user.subscription.plant_seats}
          mrrCents={user.subscription.mrr_cents}
        />
      </main>
    </div>
  );
}
