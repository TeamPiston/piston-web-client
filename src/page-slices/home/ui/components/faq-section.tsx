"use client";

import { t } from "@/shared/i18n";
import { Plus } from "lucide-react";

const questions = [
  {
    get question() { return t("3D 모델링을 몰라도 쓸 수 있나요?"); },
    get answer() { return t("네. 만들고 싶은 것을 말로 적으면 AI가 3D 모델을 만들어요. 대화를 이어 가며 고칠 수도 있어요."); },
  },
  {
    get question() { return t("사진이나 그림으로도 만들 수 있나요?"); },
    get answer() { return t("네. 갖고 있는 이미지를 첨부해서 만들 수 있어요. 이미지는 10MB까지 올릴 수 있어요."); },
  },
  {
    get question() { return t("프린터가 없어도 쓸 수 있나요?"); },
    get answer() { return t("네. 만든 모델은 STL 파일로 내려받을 수 있어요."); },
  },
  {
    get question() { return t("내가 만든 디자인은 다른 사람에게 보이나요?"); },
    get answer() { return t("처음에는 비공개예요. 마이페이지에서 공개로 바꾼 디자인만 Feed에 올라가요."); },
  },
];

export function FaqSection() {
  return (
    <section className="px-6 pb-24 pt-4 sm:px-8 lg:pb-32">
      <div className="mx-auto grid max-w-[1040px] grid-cols-1 gap-8 lg:grid-cols-[300px_minmax(0,1fr)] lg:gap-16">
        <h2 className="text-center text-[22px] font-bold tracking-tight text-zinc-950 sm:text-[28px] lg:pt-4 lg:text-left">{t("자주 묻는 질문")}</h2>
        <div className="reveal divide-y divide-zinc-200/70 overflow-hidden rounded-[28px] bg-white px-6 shadow-[0_8px_24px_rgba(30,45,90,0.06)] sm:px-10">
          {questions.map(({ question, answer }) => (
            <details key={question} className="group">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 -mx-6 px-6 py-7 transition-colors hover:text-[#4a6ee5] sm:-mx-10 sm:px-10 rounded-2xl text-[15px] focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-[#5a7bff] font-semibold text-zinc-900 [&::-webkit-details-marker]:hidden">
                {question}
                <Plus aria-hidden="true" className="h-5 w-5 shrink-0 text-[#5a7bff] transition-transform duration-300 group-open:rotate-45 motion-reduce:transition-none" />
              </summary>
              <p className="pt-2 pb-9 text-[15px] leading-8 text-zinc-600">{answer}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
