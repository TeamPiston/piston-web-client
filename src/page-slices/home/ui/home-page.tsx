import { Header } from "@/widgets/header";
import {
  FaqSection,
  FooterSection,
  HeroSection,
  StepsSection,
} from "./components";

export default function Home() {
  return (
    <div className="min-h-screen w-full overflow-x-hidden bg-[#fbfbfb] text-[#171717]">
      <Header />
      <main className="bg-[linear-gradient(180deg,#ffffff_0px,#ffffff_420px,#eef2ff_1100px,#f4f6ff_70%,#fbfbfb_100%)]">
        <HeroSection />
        <StepsSection />
        <FaqSection />
      </main>
      <FooterSection />
    </div>
  );
}
