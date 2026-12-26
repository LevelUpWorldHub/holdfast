import { Navbar } from "@/components/Navbar";
import { PricingClient } from "@/components/PricingClient";
import { getCurrentUser } from "@/lib/auth";
import { getBillingMode } from "@/lib/billing";

export const dynamic = "force-dynamic";

export default async function PricingPage() {
  const user = await getCurrentUser();
  const billingMode = getBillingMode();

  return (
    <div className="min-h-screen bg-[#05070a] text-slate-100">
      <Navbar
        user={user ? { email: user.email, name: user.name, isAdmin: user.isAdmin } : null}
        billingMode={billingMode}
      />
      <main className="mx-auto max-w-6xl px-4 py-14">
        <div className="mb-10 max-w-2xl">
          <h1 className="text-3xl font-bold text-white sm:text-4xl">Holdfast Pricing</h1>
          <p className="mt-2 text-slate-400">
            Predictable pricing per industrial plant, with a flat Enterprise ceiling for multi-site fleets.
          </p>
        </div>
        <PricingClient
          isSignedIn={Boolean(user)}
          currentPlan={user?.subscription.plan ?? null}
          billingMode={billingMode}
        />
      </main>
    </div>
  );
}
