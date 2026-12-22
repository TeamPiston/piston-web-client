import type { ReactNode } from "react";
import { Check, CornerDownLeft, Plus } from "lucide-react";
import styles from "./steps-section.module.css";

const steps = [
  {
    title: "프린터 연결",
    description: "처음 한 번만 프린터를 등록해 두면 다음부터는 골라서 쓰면 돼요.",
    details: ["프린터 이름과 IP 주소 입력", "API 키는 필요한 프린터만", "마이페이지에서 수정·삭제"],
    preview: <PrinterPreview />,
  },
  {
    title: "만들기",
    description: "3D 모델링을 몰라도 괜찮아요. 평소 말하듯 적으면 돼요.",
    details: ["글로 설명해서 3D 모델 생성", "갖고 있는 이미지를 첨부해 생성", "Feed의 다른 작품을 골라 출력"],
    preview: <PromptPreview />,
  },
  {
    title: "확인하고 다듬기",
    description: "출력하기 전에 화면에서 모양을 확인하고 고쳐요.",
    details: ["3D 미리보기를 돌려 가며 확인", "대화를 이어 가며 수정 요청", "버전 기록에서 이전 모양 다시 보기"],
    preview: <VersionPreview />,
  },
  {
    title: "출력",
    description: "등록한 프린터와 색상을 고르면 출력이 시작돼요.",
    details: ["출력 색상 선택", "마이페이지에서 진행 상황 확인", "STL 파일로 내려받기도 가능"],
    preview: <ProgressPreview />,
  },
];

export function StepsSection() {
  return (
    <section className="px-6 py-20 sm:px-8 lg:py-28">
      <div className="mx-auto max-w-[1040px]">
        <h2 className="text-center text-[22px] font-bold tracking-tight text-zinc-950 sm:text-[28px]">
          연결부터 출력까지, 네 단계
        </h2>
        <ol className="mx-auto mt-12 grid max-w-[440px] grid-cols-1 gap-6 md:max-w-none md:grid-cols-2">
          {steps.map((step, index) => (
            <li key={step.title} className={`reveal group flex flex-col rounded-[28px] bg-white p-4 sm:p-6 shadow-[0_8px_24px_rgba(30,45,90,0.06)] transition duration-300 hover:shadow-[0_16px_40px_rgba(30,45,90,0.12)] motion-safe:hover:-translate-y-1 ${styles.card}`}>
              <div aria-hidden="true" className="flex h-60 flex-col justify-center gap-3 rounded-2xl bg-[#f5f6fa] px-5 transition-colors duration-300 group-hover:bg-[#eef2ff] sm:px-7">
                {step.preview}
              </div>
              <div className="px-1 pb-1 pt-6 sm:px-0 sm:pb-0">
                <h3 className="text-lg font-bold text-zinc-950">
                  <span className="mr-2 text-[#5a7bff]">{index + 1}</span>
                  {step.title}
                </h3>
                <p className="mt-3 text-sm leading-7 text-zinc-600">{step.description}</p>
                <ul className="mt-4 space-y-2 border-t border-zinc-100 pt-4">
                  {step.details.map((detail) => (
                    <li key={detail} className="flex gap-2 text-sm leading-6 text-zinc-500">
                      <Check aria-hidden="true" className="mt-1 h-4 w-4 shrink-0 text-[#5a7bff]" />
                      {detail}
                    </li>
                  ))}
                </ul>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function PrinterPreview() {
  return (
    <>
      {[
        ["프린터 이름", "교실 프린터"],
        ["프린터 주소", "http://192.0.2.24:7125"],
      ].map(([label, value]) => (
        <div key={label} className="rounded-xl bg-white px-4 py-3">
          <p className="text-xs text-zinc-400">{label}</p>
          <p className="mt-1 truncate text-sm font-medium text-zinc-800">{value}</p>
        </div>
      ))}
      <p className={`${styles.press} rounded-xl bg-[#5a7bff] py-2.5 text-center text-sm font-semibold text-white`}>등록하기</p>
    </>
  );
}

function Bubble({ children, mine = false }: { children: ReactNode; mine?: boolean }) {
  return (
    <p className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm ${mine ? "self-end rounded-br-md bg-[#5a7bff] text-white" : "self-start rounded-bl-md bg-white text-zinc-600"}`}>
      {children}
    </p>
  );
}

function PromptPreview() {
  return (
    <>
      <Bubble mine>화분 받침 만들어줘</Bubble>
      <div className={`flex flex-col ${styles.reply}`}>
        <Bubble>원형 받침대를 만들었어요.</Bubble>
      </div>
      <div className="mt-2 flex h-11 items-center gap-3 rounded-xl bg-white px-4 text-zinc-400">
        <Plus className="h-4 w-4" />
        <span className="min-w-0 flex-1 truncate text-sm">메시지를 입력해 주세요.</span>
        <CornerDownLeft className="h-4 w-4" />
      </div>
    </>
  );
}

function VersionPreview() {
  return (
    <>
      {[
        ["v3", "손잡이 홈 추가", true],
        ["v2", "바닥 지름 넓힘", false],
        ["v1", "화분 받침 생성", false],
      ].map(([version, label, current]) => (
        <div key={String(version)} className={`${styles[`version${String(version).slice(1)}`]} flex items-center gap-3 rounded-xl px-4 py-3 text-sm ${current ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-400"}`}>
          <span className="font-semibold">{version}</span>
          <span className="flex-1">{label}</span>
          {current && <Check className="h-4 w-4 text-[#5a7bff]" />}
        </div>
      ))}
    </>
  );
}

function ProgressPreview() {
  return (
    <div className="rounded-2xl bg-white p-5 shadow-sm">
      <p className="text-xs font-semibold text-[#5a7bff]">출력 중</p>
      <p className="mt-2 text-base font-bold text-zinc-900">화분 받침</p>
      <p className={`mt-5 text-2xl font-bold text-zinc-900 ${styles.percent}`} />
      <div className="mt-2 h-2 rounded-full bg-zinc-100">
        <div className={`h-2 w-[62%] origin-left rounded-full bg-[#5a7bff] ${styles.bar}`} />
      </div>
    </div>
  );
}
