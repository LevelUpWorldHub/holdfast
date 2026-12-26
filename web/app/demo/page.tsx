import Link from "next/link";
import Remote from "@/components/Remote";
import { Navbar } from "@/components/Navbar";
import { getCurrentUser } from "@/lib/auth";
import { getBillingMode } from "@/lib/billing";

export const dynamic = "force-dynamic";

export default async function DemoPage() {
  const user = await getCurrentUser();
  const billingMode = getBillingMode();

  return (
    <div className="min-h-screen bg-[#05070a] text-slate-100">
      <Navbar
        user={user ? { email: user.email, name: user.name, isAdmin: user.isAdmin } : null}
        billingMode={billingMode}
      />
      <div className="border-b border-slate-800/80 bg-slate-900/50 px-4 py-2 text-center text-xs text-slate-300">
        Interactive Public Sandbox Twin ·{" "}
        {user ? (
          <Link href="/dashboard" className="font-medium text-emerald-400 underline hover:text-emerald-300">
            Open your authenticated Dashboard to persist audit receipts & manage plants
          </Link>
        ) : (
          <Link href="/signup" className="font-medium text-emerald-400 underline hover:text-emerald-300">
            Create a free account to persist plants, audit logs & unlock Pro gateways
          </Link>
        )}
      </div>
      <Remote />
    </div>
  );
}
