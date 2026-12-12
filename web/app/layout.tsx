import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Holdfast - one-handed plant remote",
  description: "The one-handed plant remote that shows you the next 15 minutes before you change anything, then proves what happened.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#05070a" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#05070a] text-slate-100 antialiased">{children}</body>
    </html>
  );
}
