import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { PrinterProvider } from "@/features/printer-management";
import { AuthProvider } from "@/entities/session";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: { default: "Piston", template: "%s | Piston" },
  description: "말 한마디로 3D 모델을 만들고 출력까지. Idea festival 2026",
  openGraph: {
    title: "PISTON",
    description: "말 한마디로 3D 모델을 만들고 출력까지",
    siteName: "Piston",
    locale: "ko_KR",
    type: "website",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="ko"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <AuthProvider>
          <PrinterProvider>{children}</PrinterProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
