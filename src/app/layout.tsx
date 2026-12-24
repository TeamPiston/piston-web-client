import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { PrinterProvider } from "@/features/printer-management";
import { AuthProvider } from "@/entities/session";
import { translate } from "@/shared/i18n";
import { LocaleGate } from "./locale-gate";
import { getRequestLocale } from "@/shared/i18n/server";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// 새로고침하면 브라우저가 이전 스크롤 위치를 되살려 화면이 내려간 채 열린다. 새로고침일 때만 맨 위에서 시작하고, 뒤로 가기의 위치 복원은 그대로 둔다.
const startReloadAtTop = `if(performance.getEntriesByType("navigation")[0]?.type==="reload"){history.scrollRestoration="manual";addEventListener("load",function(){scrollTo(0,0);setTimeout(function(){scrollTo(0,0);history.scrollRestoration="auto"},0)})}`;

const DESCRIPTION = "말 한마디로 3D 모델을 만들고 출력까지";
const OG_LOCALES = { ko: "ko_KR", en: "en_US", ja: "ja_JP" };

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getRequestLocale();
  const description = translate(locale, DESCRIPTION);
  return {
    title: { default: "Piston", template: "%s | Piston" },
    description: `${description}. Idea festival 2026`,
    openGraph: {
      title: "PISTON",
      description,
      siteName: "Piston",
      locale: OG_LOCALES[locale],
      type: "website",
    },
  };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const locale = await getRequestLocale();
  return (
    <html
      lang={locale}
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <script dangerouslySetInnerHTML={{ __html: startReloadAtTop }} />
        <LocaleGate locale={locale}>
          <AuthProvider>
            <PrinterProvider>{children}</PrinterProvider>
          </AuthProvider>
        </LocaleGate>
      </body>
    </html>
  );
}
