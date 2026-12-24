"use client";

import { t } from "@/shared/i18n";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Eye, EyeOff } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/entities/session";
import {
  ACCOUNT_PASSWORD_GUIDANCE, countValidatorCharacters, getAccountPasswordRules, isValidAccountPassword,
  limitAccountPasswordInput, MAX_ACCOUNT_PASSWORD_LENGTH,
} from "@/shared/lib/account-password-policy";
import { isMockModeEnabled } from "@/shared/mock/mock-data";
import { Button, TextInput } from "@/shared/ui";
import { InputRules } from "@/shared/ui/input-rules";
import { resetPassword } from "../api/recovery";
import { useRecoveryRequest } from "../model/use-recovery-request";

const MAX_RESET_TOKEN_LENGTH = 128;
// TextInput의 기본 테두리 색보다 우선해야 한다.
const INVALID_INPUT_CLASSES = "border-red-400! bg-red-50/10! focus:border-red-500! focus:ring-red-500!";

const FIELD_ERROR_CLASSES = "text-[11px] font-medium text-red-500";
const NO_MISSING_FIELDS = { token: false, password: false, confirmation: false };

interface PasswordInputControlsProps {
  label: string;
  value: string;
  isVisible: boolean;
  disabled: boolean;
  onToggle: () => void;
}

function PasswordInputControls({ label, value, isVisible, disabled, onToggle }: PasswordInputControlsProps) {
  return (
    <div className="absolute right-4 top-1/2 flex -translate-y-1/2 items-center gap-2">
      <button
        type="button"
        onClick={onToggle}
        disabled={disabled}
        aria-label={`${label} ${isVisible ? t("숨기기") : t("표시")}`}
        className="-m-2 p-2 text-gray-500 hover:text-gray-700 disabled:cursor-not-allowed disabled:text-gray-400"
      >
        {isVisible ? <EyeOff aria-hidden="true" className="h-4 w-4" /> : <Eye aria-hidden="true" className="h-4 w-4" />}
      </button>
      <span className="select-none text-xs font-medium text-gray-500">
        {countValidatorCharacters(value)} / {MAX_ACCOUNT_PASSWORD_LENGTH}
      </span>
    </div>
  );
}

export function ResetPasswordForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const mock = isMockModeEnabled();
  const { prepareLocalSignOut } = useAuth();
  const [token, setToken] = useState(() => {
    const codes = searchParams.getAll("token");
    return codes.length === 1 ? codes[0] : "";
  });
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [isComplete, setIsComplete] = useState(false);
  const [missingFields, setMissingFields] = useState(NO_MISSING_FIELDS);
  const tokenRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmationRef = useRef<HTMLInputElement>(null);
  const { error, setError, isSubmitting, submit } = useRecoveryRequest({ reset: true });

  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("token")) return;
    url.searchParams.delete("token");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  }, []);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (mock || isSubmitting || isComplete) return;

    const code = token.trim();
    const missing = { token: !code, password: !password, confirmation: !confirmation };
    const isTokenTooLong = countValidatorCharacters(code) > MAX_RESET_TOKEN_LENGTH;
    const firstInvalidInput = missing.token || isTokenTooLong ? tokenRef
      : !isValidAccountPassword(password) ? passwordRef
        : password !== confirmation ? confirmationRef : null;
    setMissingFields(missing);
    if (firstInvalidInput) {
      if (isTokenTooLong) setError(t("재설정 코드는 128자 이내로 입력해 주세요."));
      else if (missing.token || missing.password || missing.confirmation) setError("");
      else if (firstInvalidInput === passwordRef) setError(ACCOUNT_PASSWORD_GUIDANCE);
      else setError(t("새 비밀번호와 확인 입력이 일치하지 않아요."));
      firstInvalidInput.current?.focus();
      return;
    }

    const signOutCurrentSession = prepareLocalSignOut();
    void submit((signal) => resetPassword(code, password, signal), async (signal) => {
      setToken("");
      setPassword("");
      setConfirmation("");
      setIsComplete(true);
      await signOutCurrentSession(() => {
        if (!signal.aborted) router.replace("/login");
      });
    });
  };

  const isDisabled = mock || isSubmitting || isComplete;
  const isPasswordInvalid = password.length > 0 && !isValidAccountPassword(password);
  const confirmationError = missingFields.confirmation ? t("새 비밀번호를 한 번 더 입력해 주세요.")
    : confirmation.length > 0 && password !== confirmation ? t("비밀번호가 일치하지 않습니다.") : "";
  const clearMissing = (field: keyof typeof NO_MISSING_FIELDS) =>
    setMissingFields((previous) => ({ ...previous, [field]: false }));

  return (
    <div className="box-border w-full bg-white p-5 sm:p-8">
      <h1 className="mb-3 text-base font-semibold text-gray-900">{t("비밀번호 재설정")}</h1>
      {mock && <p role="status" className="mb-3 text-sm text-gray-600">{t("데모에서는 비밀번호를 변경할 수 없어요.")}</p>}

      {isComplete && <p role="status" className="mb-3 text-sm text-gray-700">{t("비밀번호를 변경했어요.")}</p>}

      <form method="post" noValidate onSubmit={handleSubmit} aria-busy={isSubmitting} className="space-y-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-x-3">
            <label htmlFor="reset-code" className="text-sm text-gray-700">{t("재설정 코드")}</label>
            <span id="reset-code-error" aria-live="polite" className={FIELD_ERROR_CLASSES}>
              {missingFields.token && t("재설정 코드를 입력해 주세요.")}
            </span>
          </div>
          <TextInput ref={tokenRef} id="reset-code" type="password" autoComplete="one-time-code" spellCheck={false}
            value={token} onChange={(event) => { setToken(event.target.value); clearMissing("token"); }}
            aria-describedby={missingFields.token ? "reset-code-error" : undefined}
            aria-invalid={missingFields.token} className={missingFields.token ? INVALID_INPUT_CLASSES : ""}
            disabled={isDisabled} required />
        </div>
        <div className="space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-x-3">
            <label htmlFor="new-password" className="text-sm text-gray-700">{t("새 비밀번호")}</label>
            <span id="new-password-error" aria-live="polite" className={FIELD_ERROR_CLASSES}>
              {missingFields.password && t("새 비밀번호를 입력해 주세요.")}
            </span>
          </div>
          <div id="reset-password-policy" className="space-y-1.5 pb-0.5">
            <p className={isPasswordInvalid ? "text-xs font-medium text-red-500" : "text-xs text-gray-600"}>
              {ACCOUNT_PASSWORD_GUIDANCE}
            </p>
            <InputRules rules={getAccountPasswordRules(password)} />
          </div>
          <div className="relative">
            <TextInput ref={passwordRef} id="new-password" type={showPassword ? "text" : "password"} autoComplete="new-password" spellCheck={false}
              value={password}
              onChange={(event) => { setPassword(limitAccountPasswordInput(event.target.value)); clearMissing("password"); }}
              aria-describedby={missingFields.password ? "new-password-error reset-password-policy" : "reset-password-policy"}
              aria-invalid={isPasswordInvalid || missingFields.password}
              className={`pr-24 ${isPasswordInvalid || missingFields.password ? INVALID_INPUT_CLASSES : ""}`}
              disabled={isDisabled} required />
            <PasswordInputControls label={t("새 비밀번호")} value={password} isVisible={showPassword} disabled={isDisabled}
              onToggle={() => setShowPassword((previous) => !previous)} />
          </div>
        </div>
        <div className="space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-x-3">
            <label htmlFor="confirm-password" className="text-sm text-gray-700">{t("새 비밀번호 확인")}</label>
            <span id="confirm-password-error" aria-live="polite" className={FIELD_ERROR_CLASSES}>{confirmationError}</span>
          </div>
          <div className="relative">
            <TextInput ref={confirmationRef} id="confirm-password" type={showConfirmation ? "text" : "password"} autoComplete="new-password" spellCheck={false}
              value={confirmation}
              onChange={(event) => { setConfirmation(limitAccountPasswordInput(event.target.value)); clearMissing("confirmation"); }}
              aria-describedby={confirmationError ? "confirm-password-error" : undefined}
              aria-invalid={Boolean(confirmationError)} className={`pr-24 ${confirmationError ? INVALID_INPUT_CLASSES : ""}`}
              disabled={isDisabled} required />
            <PasswordInputControls label={t("새 비밀번호 확인")} value={confirmation} isVisible={showConfirmation} disabled={isDisabled}
              onToggle={() => setShowConfirmation((previous) => !previous)} />
          </div>
        </div>
        {error && <p role="alert" className="text-xs font-medium text-red-600">{error}</p>}
        <Button type="submit" disabled={isDisabled}>
          {isSubmitting ? t("변경 중...") : t("비밀번호 변경")}
        </Button>
      </form>

      <div className="mt-6 flex flex-wrap justify-center gap-x-4 gap-y-2 text-xs font-medium text-gray-600">
        <Link href="/find-pwd" className="-my-2 py-2 hover:text-gray-900">{t("새 코드 요청")}</Link>
        <Link href="/login" className="-my-2 py-2 hover:text-gray-900">{t("로그인")}</Link>
      </div>
    </div>
  );
}
