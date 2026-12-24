"use client";

import { t } from "@/shared/i18n";
import { useId, useRef, useState, type FormEvent } from "react";
import { countValidatorCharacters } from "@/shared/lib/account-password-policy";
import { TextInput, useNativeDialog } from "@/shared/ui";
import { getServerMessages } from "../model/server-messages";

const MAX_TITLE_LENGTH = 100;
const MAX_DESCRIPTION_LENGTH = 1000;
const FIELD_ERROR_CLASSES = "text-[11px] font-medium text-red-500";
// TextInput의 기본 테두리 색보다 우선해야 한다.
const INVALID_INPUT_CLASSES = "border-red-400! bg-red-50/10! focus:border-red-500! focus:ring-red-500!";

interface PublishArtworkDialogProps {
  onClose: () => void;
  onPublish: (input: { title: string; description?: string }) => Promise<void>;
}

/** Feed에 공개할 제목과 설명을 입력받는다. 열려 있는 동안에만 마운트한다. */
export function PublishArtworkDialog({ onClose, onPublish }: PublishArtworkDialogProps) {
  const id = useId();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [isTitleMissing, setIsTitleMissing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const submitting = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);

  const close = () => {
    if (!submitting.current) onClose();
  };
  const { dialogRef, onCancel } = useNativeDialog({ onClose: close, initialFocusRef: titleRef });

  // 서버로 보내는 값(앞뒤 공백 제거)을 서버와 같은 기준으로 센다.
  const trimmedTitle = title.trim();
  const trimmedDescription = description.trim();
  const titleLength = countValidatorCharacters(trimmedTitle);
  const descriptionLength = countValidatorCharacters(trimmedDescription);
  const titleError = isTitleMissing ? t("제목을 입력해 주세요.")
    : titleLength > MAX_TITLE_LENGTH ? t("제목은 {0}자 이내로 입력해 주세요.", MAX_TITLE_LENGTH) : "";
  const descriptionError = descriptionLength > MAX_DESCRIPTION_LENGTH
    ? t("설명은 {0}자 이내로 입력해 주세요.", MAX_DESCRIPTION_LENGTH) : "";

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting.current) return;
    if (!trimmedTitle || titleError) {
      setIsTitleMissing(!trimmedTitle);
      titleRef.current?.focus();
      return;
    }
    if (descriptionError) {
      descriptionRef.current?.focus();
      return;
    }

    submitting.current = true;
    // 버튼이 비활성화돼도 포커스가 창 밖으로 나가지 않게 한다.
    headingRef.current?.focus({ preventScroll: true });
    setIsSubmitting(true);
    setErrors([]);
    try {
      await onPublish({ title: trimmedTitle, ...(trimmedDescription ? { description: trimmedDescription } : {}) });
    } catch (cause) {
      const messages = getServerMessages(cause);
      setErrors(messages.length > 0 ? messages : [t("Feed에 공개하지 못했어요. 잠시 후 다시 시도해 주세요.")]);
    } finally {
      submitting.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      onCancel={onCancel}
      aria-labelledby={`${id}-heading`}
      className="m-auto max-h-[90dvh] w-[min(92vw,28rem)] flex-col overflow-hidden rounded-2xl bg-white p-6 text-left backdrop:bg-black/40 open:flex"
    >
      <h2 ref={headingRef} id={`${id}-heading`} tabIndex={-1} className="shrink-0 text-lg font-bold outline-none">{t("Feed에 공개")}</h2>
      <form noValidate onSubmit={(event) => void handleSubmit(event)} aria-busy={isSubmitting} className="flex min-h-0 flex-col">
        {/* 낮은 화면에서는 본문만 스크롤하고 아래 버튼은 항상 보이게 한다. */}
        <div className="-mx-6 mt-3 min-h-0 space-y-4 overflow-y-auto px-6 py-1">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-x-3">
              <label htmlFor={`${id}-title`} className="text-sm text-gray-700">{t("제목 (필수)")}</label>
              <span id={`${id}-title-error`} aria-live="polite" className={FIELD_ERROR_CLASSES}>{titleError}</span>
            </div>
            <TextInput
              ref={titleRef}
              id={`${id}-title`}
              value={title}
              onChange={(event) => { setTitle(event.target.value); setIsTitleMissing(false); }}
              placeholder={t("작품 제목을 입력해 주세요.")}
              autoComplete="off"
              readOnly={isSubmitting}
              required
              aria-invalid={Boolean(titleError)}
              aria-describedby={`${titleError ? `${id}-title-error ` : ""}${id}-title-count`}
              className={titleError ? INVALID_INPUT_CLASSES : ""}
            />
            <p id={`${id}-title-count`} className="text-right text-xs text-gray-500">{titleLength}/{MAX_TITLE_LENGTH}</p>
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-x-3">
              <label htmlFor={`${id}-description`} className="text-sm text-gray-700">{t("설명 (선택)")}</label>
              <span id={`${id}-description-error`} aria-live="polite" className={FIELD_ERROR_CLASSES}>{descriptionError}</span>
            </div>
            <textarea
              ref={descriptionRef}
              id={`${id}-description`}
              rows={4}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={t("작품을 소개해 주세요.")}
              readOnly={isSubmitting}
              aria-invalid={Boolean(descriptionError)}
              aria-describedby={`${descriptionError ? `${id}-description-error ` : ""}${id}-description-count`}
              className={`block w-full resize-none rounded-xl border px-4 py-3 text-sm placeholder-gray-400 transition-all focus:ring-1 focus:outline-none ${
                descriptionError
                  ? "border-red-400 bg-red-50/10 focus:border-red-500 focus:ring-red-500"
                  : "border-gray-200 bg-white/80 focus:border-[#5B7FFF] focus:ring-[#5B7FFF]"
              }`}
            />
            <p id={`${id}-description-count`} className="text-right text-xs text-gray-500">
              {descriptionLength}/{MAX_DESCRIPTION_LENGTH}
            </p>
          </div>
        </div>
        <div className="mt-3 shrink-0">
          {errors.length > 0 && (
            <div role="alert" className="mb-3 max-h-24 overflow-y-auto text-sm break-words text-red-700">
              {errors.map((message, index) => <p key={index}>{message}</p>)}
            </div>
          )}
          <div className="flex justify-end gap-3">
            <button type="button" onClick={close} disabled={isSubmitting} className="rounded-lg border px-3 py-2 disabled:opacity-50">{t("취소")}</button>
            <button type="submit" disabled={isSubmitting}
              className="rounded-lg bg-[#5a7bff] px-3 py-2 font-semibold text-white disabled:opacity-50">
              {isSubmitting ? t("공개 중...") : t("공개하기")}
            </button>
          </div>
        </div>
      </form>
    </dialog>
  );
}
