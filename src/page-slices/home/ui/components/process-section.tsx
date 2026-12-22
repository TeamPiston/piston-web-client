import { isMockModeEnabled } from "@/shared/mock/mock-data";

const isMock = isMockModeEnabled();

const processSteps = [
  // API 모드는 서버에 설정된 프린터 한 대를 함께 쓰므로 연결 단계가 없다.
  ...(isMock ? [{ title: "연결", description: "프린터를 한 번 등록해 둬요" }] : []),
  {
    title: "만들기",
    description: "말로 설명하거나 Feed에서 골라요",
  },
  {
    title: "검증",
    description: "출력 가능한지 자동으로 검사해요",
  },
  {
    title: "출력",
    description: isMock ? "연결한 프린터에서 바로 출력해요" : "학교 3D 프린터에서 바로 출력해요",
  },
];

export function ProcessSection() {
  return (
    <section className="border-t border-zinc-100 bg-zinc-50 px-6 py-20 sm:px-8">
      <div className="mx-auto max-w-[1040px]">
        <h2 className="text-center text-3xl font-extrabold text-zinc-950 sm:text-4xl">
          {isMock ? "연결부터 출력까지, 네 단계면 끝나요" : "만들기부터 출력까지, 세 단계면 끝나요"}
        </h2>
        <div className={`mt-12 grid gap-5 ${isMock ? "sm:grid-cols-2 lg:grid-cols-4" : "sm:grid-cols-3"}`}>
          {processSteps.map((step, index) => (
            <article
              key={step.title}
              className="min-h-36 rounded-lg border border-zinc-200 bg-white p-6 shadow-sm"
            >
              <p className="text-xs font-extrabold text-[#5B7FFF]">{String(index + 1).padStart(2, "0")}</p>
              <h3 className="mt-5 text-lg font-extrabold text-zinc-950">{step.title}</h3>
              <p className="mt-3 text-sm font-medium leading-6 text-zinc-500">
                {step.description}
              </p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
