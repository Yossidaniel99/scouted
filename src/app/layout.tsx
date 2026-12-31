import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { AppShell } from "@/components/AppShell";
import { getSessionUser } from "@/lib/auth";
import { siteUrl } from "@/lib/legal";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const dynamic = "force-dynamic";

const publicSite = siteUrl();
const description =
  "Buy fractional play-money shares in football players and young prospects. Start with €10M. A free simulation, not real money.";

export const metadata: Metadata = {
  metadataBase: new URL(publicSite),
  title: "Exchange XI — football player stocks",
  description,
  icons: { icon: "/favicon.svg", apple: "/icons/apple-touch-icon.png" },
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, statusBarStyle: "black-translucent", title: "Exchange XI" },
  alternates: { canonical: "/" },
  openGraph: {
    title: "Exchange XI",
    description,
    url: publicSite,
    siteName: "Exchange XI",
    images: [{ url: "/og.jpg", width: 1200, height: 630, type: "image/jpeg" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Exchange XI",
    description,
    images: ["/og.jpg"],
  },
};

export const viewport: Viewport = {
  themeColor: "#07080b",
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const user = await getSessionUser();
  return (
    <html lang="en">
      <body className={`${geistSans.variable} ${geistMono.variable} antialiased`}>
        <AppShell user={user}>{children}</AppShell>
      </body>
    </html>
  );
}
