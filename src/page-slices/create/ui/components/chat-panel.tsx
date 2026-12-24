"use client";

import { t } from "@/shared/i18n";
import { CornerDownLeft, PanelLeft, Plus, X } from "lucide-react";
import Image from "next/image";
import { memo, type ChangeEvent, type ClipboardEvent, type DragEvent, type FormEvent, type KeyboardEvent } from "react";
import { ChatMarkdown } from "./chat-markdown";
import { ChatMessageImage } from "./chat-message-image";
import { isMockModeEnabled } from "@/shared/mock/mock-data";
import { DemoNotice } from "@/shared/ui/demo-notice";
import type { AttachedImage, ChatMessage } from "../../model/types";
import {
  AiLoadingCard,
  CopyrightWarningCard,
  PrintCorrectionCard,
  PrintWarningCard,
} from "./chat-message-cards";

interface ChatPanelProps {
  historyControls?: React.ReactNode;
  historyMenuExpanded?: boolean;
  messageListRef?: React.RefObject<HTMLDivElement | null>;
  hint?: string;
  submitDisabled?: boolean;
  feedback?: React.ReactNode;
  submissionDisabled?: boolean;
  showLoadingCard?: boolean;
  attachedImages: AttachedImage[];
  attachmentError: string | null;
  draft: string;
  draftTextareaRef: React.RefObject<HTMLTextAreaElement | null>;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  isGenerated: boolean;
  isLoading: boolean;
  imageAccept: string;
  isPrintBlocked: boolean;
  messages: ChatMessage[];
  onAutoFix?: (messageId: string) => void;
  onDraftChange: (value: string) => void;
  onDragOver: (event: DragEvent<HTMLFormElement>) => void;
  onDrop: (event: DragEvent<HTMLFormElement>) => void;
  onFileChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onInputKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  onPaste: (event: ClipboardEvent<HTMLElement>) => void;
  onRemoveAttachment: (imageId: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onToggleHistory: () => void;
}

type ChatMessageListProps = Pick<ChatPanelProps,
  "messageListRef" | "messages" | "isLoading" | "showLoadingCard" | "isPrintBlocked" | "onAutoFix">;

const ChatMessageList = memo(function ChatMessageList({
  messageListRef, messages, isLoading, showLoadingCard, isPrintBlocked, onAutoFix,
}: ChatMessageListProps) {
  const latestPrintWarningId = [...messages].reverse().find((message) => message.hasPrintIssue)?.id;

  return (
    <div
      ref={messageListRef}
      className={`chat-scroll -mr-3 min-h-0 flex-1 space-y-4 overflow-y-auto pb-6 pr-0.5 pt-4${messageListRef ? " [overflow-anchor:none]" : ""}`}
    >
      {messages.map((message) => (
        <div
          key={message.id}
          data-chat-id={messageListRef ? message.id : undefined}
          tabIndex={messageListRef ? -1 : undefined}
          className={message.role === "user" ? "flex justify-end" : "flex justify-start"}
        >
          {message.isCopyrightIssue && message.copyrightWarning ? (
            <CopyrightWarningCard warning={message.copyrightWarning} />
          ) : message.printCorrection ? (
            <PrintCorrectionCard correction={message.printCorrection} />
          ) : message.hasPrintIssue && message.printWarning ? (
            <PrintWarningCard
              warning={message.printWarning}
              isDisabled={
                isLoading ||
                !isPrintBlocked ||
                message.isPrintIssueResolved === true ||
                message.id !== latestPrintWarningId
              }
              onAutoFix={() => onAutoFix?.(message.id)}
            />
          ) : (
            <div
              className={[
                "min-w-0 max-w-[88%] space-y-2 rounded-2xl px-4 py-3 text-sm leading-6",
                message.role === "user"
                  ? "rounded-br-md bg-[#5a7bff] text-white"
                  : "rounded-bl-md border border-gray-200 bg-white text-gray-950",
              ].join(" ")}
            >
              {message.images?.map((image, index) => (
                <ChatMessageImage key={index} image={image} />
              ))}
              {message.content && (message.role === "user"
                ? <p className="whitespace-pre-wrap break-words">{message.content}</p>
                : <ChatMarkdown content={message.content} />)}
              {message.deliveryNote && <p className="text-xs opacity-90">{message.deliveryNote}</p>}
            </div>
          )}
        </div>
      ))}
      {isLoading && showLoadingCard && <AiLoadingCard />}
    </div>
  );
});

export function ChatPanel({
  historyControls,
  historyMenuExpanded,
  messageListRef,
  hint = t("참고 이미지가 자세할수록 원하는 결과물에 가깝게 만들어져요"),
  submitDisabled = false,
  feedback,
  submissionDisabled = false,
  showLoadingCard = true,
  attachedImages,
  attachmentError,
  draft,
  draftTextareaRef,
  fileInputRef,
  isGenerated,
  isLoading,
  imageAccept,
  isPrintBlocked,
  messages,
  onAutoFix,
  onDraftChange,
  onDragOver,
  onDrop,
  onFileChange,
  onInputKeyDown,
  onPaste,
  onRemoveAttachment,
  onSubmit,
  onToggleHistory,
}: ChatPanelProps) {
  const composerDisabled = isLoading || submissionDisabled;
  // 여닫기 버튼이 목록을 따라 움직이지 않도록, section에는 relative를 두지 않고 main을 기준으로 놓는다.
  return (
    <section className="flex min-h-[720px] min-w-0 flex-col border-r border-gray-200 bg-white px-6 pb-[52px] pt-16 xl:min-h-0 xl:overflow-hidden 2xl:px-[60px]">
      <button
        type="button"
        onClick={onToggleHistory}
        aria-label={t("대화 메뉴 열기")}
        aria-expanded={historyMenuExpanded}
        aria-controls={historyMenuExpanded === undefined ? undefined : "create-chat-history-menu"}
        title={t("대화 메뉴")}
        className="absolute left-4 top-4 z-40 flex h-9 w-9 items-center justify-center rounded-lg text-gray-500 transition hover:bg-gray-100 hover:text-gray-950 motion-safe:active:scale-90"
      >
        <PanelLeft className="h-5 w-5" strokeWidth={1.8} aria-hidden="true" />
      </button>

      {historyControls}
      <DemoNotice isVisible={isMockModeEnabled()} className="mx-auto mb-3 w-full max-w-[560px] shrink-0">
        <p>{t("3D 모델 생성과 출력은 데모 시뮬레이션이에요. 실제 프린터는 작동하지 않습니다.")}</p>
      </DemoNotice>

      <div
        className={[
          "mx-auto flex min-h-0 w-full max-w-[704px] flex-1 flex-col px-3",
          isGenerated || isLoading || messages.length > 0
            ? "overflow-hidden"
            : "justify-end pb-8",
        ].join(" ")}
      >
        {isGenerated || isLoading || messages.length > 0 ? (
          <ChatMessageList
            messageListRef={messageListRef}
            messages={messages}
            isLoading={isLoading}
            showLoadingCard={showLoadingCard}
            isPrintBlocked={isPrintBlocked}
            onAutoFix={onAutoFix}
          />
        ) : (
          <div className="flex flex-1 items-end justify-center pb-3">
            <h1 className="text-center text-xl font-medium text-gray-950">{t("오늘은 어떤 디자인을 생성할까요?")}</h1>
          </div>
        )}

        {feedback}
        <form onSubmit={onSubmit} onDragOver={onDragOver} onDrop={onDrop} className="w-full">
          <div className={[
            "flex min-h-16 flex-col justify-center rounded-[28px] bg-white px-3 py-2.5 shadow-sm",
            attachmentError ? "border-2 border-red-400" : "border border-[#5a7bff]",
          ].join(" ")}>
            <input
              ref={fileInputRef}
              type="file"
              accept={imageAccept}
              disabled={composerDisabled}
              onChange={onFileChange}
              tabIndex={-1}
              className="sr-only"
            />
            {attachedImages.length > 0 && (
              <div className="mb-3 flex gap-2">
                {attachedImages.map((image) => (
                  <div
                    key={image.id}
                    className="group relative h-16 w-16 overflow-hidden rounded-lg bg-gray-200"
                  >
                    <Image
                      src={image.url}
                      alt={t("첨부 이미지 미리보기: {0}", image.name)}
                      width={64}
                      height={64}
                      unoptimized
                      className="h-full w-full object-contain"
                    />
                    <button
                      type="button"
                      onClick={() => onRemoveAttachment(image.id)}
                      disabled={submissionDisabled}
                      aria-label={t("{0} 첨부 이미지 삭제", image.name)}
                      title={t("첨부 이미지 삭제")}
                      className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5a7bff] cursor-pointer"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="flex min-h-10 items-end gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={composerDisabled}
                aria-label={t("참고 이미지 첨부")}
                aria-describedby={attachmentError ? "create-attachment-error" : undefined}
                title={t("참고 이미지 첨부")}
                className="group flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-gray-950 transition enabled:hover:bg-[#eef2ff] enabled:hover:text-[#5a7bff] disabled:cursor-not-allowed disabled:text-gray-300 motion-safe:enabled:active:scale-90"
              >
                <Plus className="h-6 w-6 motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-enabled:group-hover:rotate-90" strokeWidth={1.8} aria-hidden="true" />
              </button>
              <textarea
                ref={draftTextareaRef}
                value={draft}
                onChange={(event) => onDraftChange(event.currentTarget.value)}
                onKeyDown={onInputKeyDown}
                onPaste={onPaste}
                disabled={composerDisabled}
                rows={1}
                placeholder={t("메시지를 입력해 주세요.")}
                aria-label={t("디자인 생성 메시지")}
                className="max-h-[200px] min-h-10 min-w-0 flex-1 resize-none overflow-hidden border-0 bg-transparent py-2 text-base leading-6 text-gray-950 outline-none placeholder:text-gray-400"
              />
              <button
                type="submit"
                disabled={composerDisabled || submitDisabled}
                aria-label={t("메시지 전송")}
                title={t("메시지 전송")}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-gray-950 transition-colors hover:text-[#5a7bff] disabled:cursor-not-allowed disabled:text-gray-300"
              >
                <CornerDownLeft className="h-6 w-6" strokeWidth={1.8} aria-hidden="true" />
              </button>
            </div>
          </div>
          {attachmentError && (
            <p id="create-attachment-error" role="alert" className="mt-2 text-center text-xs text-red-500">
              {attachmentError}
            </p>
          )}
          <p className="mt-3 text-center text-xs text-gray-400">
            {hint}
          </p>
        </form>
      </div>
    </section>
  );
}
