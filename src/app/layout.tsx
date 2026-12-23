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

// 새로고침하면 브라우저가 이전 스크롤 위치를 되살려 화면이 내려간 채 열린다. 새로고침일 때만 맨 위에서 시작하고, 뒤로 가기의 위치 복원은 그대로 둔다.
const startReloadAtTop = `if(performance.getEntriesByType("navigation")[0]?.type==="reload"){history.scrollRestoration="manual";addEventListener("load",function(){scrollTo(0,0);setTimeout(function(){scrollTo(0,0);history.scrollRestoration="auto"},0)})}`;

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
        <script dangerouslySetInnerHTML={{ __html: startReloadAtTop }} />
        <AuthProvider>
          <PrinterProvider>{children}</PrinterProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
