import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "DreamMe — Internal",
  description: "Private dashboard for the DreamMe team.",
  // Name under the iPhone Home Screen icon (icon files: src/app/icon.png, src/app/apple-icon.png).
  appleWebApp: { title: "DAD" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#FFFFFF",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <div id="app-root">{children}</div>
      </body>
    </html>
  );
}
