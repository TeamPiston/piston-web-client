"use client";

import { t } from "@/shared/i18n";
import { Eye, EyeOff } from "lucide-react";
import {
  ACCOUNT_PASSWORD_GUIDANCE, countValidatorCharacters, getAccountPasswordRules, MAX_ACCOUNT_PASSWORD_LENGTH,
  limitAccountPasswordInput,
} from "@/shared/lib/account-password-policy";
import { DemoNotice } from "@/shared/ui/demo-notice";
import { InputRules } from "@/shared/ui/input-rules";
import { useRegisterForm } from "../model/use-register-form";
import { getIdRules } from "../model/validation";

export function RegisterForm() {
  const {
    email,
    setEmail,
    emailTouched,
    setEmailTouched,
    emailValid,
    authCode,
    authCodeValid,
    authError,
    handleAuthCodeChange,
    id,
    setId,
    idTouched,
    setIdTouched,
    idValid,
    password,
    setPassword,
    passwordTouched,
    setPasswordTouched,
    passwordValid,
    showPassword,
    togglePasswordVisibility,
    isFormValid,
    handleEmailAuth,
    handleSubmit,
    isMockMode,
    isRegistrationAvailable,
    pendingAction,
    requestError,
    requestMessage,
    isSignupComplete,
    isLoginRequired,
  } = useRegisterForm();

  const invalidAuthCode = authError || (authCode.length > 0 && !authCodeValid);

  return (
    <form onSubmit={handleSubmit} className="box-border w-full max-w-[500px] space-y-5 text-sm">
      <DemoNotice isVisible={isMockMode}>
        <p id="register-mock-limitations">{t("데모 모드에서는 이메일 인증 및 계정 생성이 지원되지 않습니다. 이메일과 비밀번호 입력 형식은 확인할 수 있습니다.")}</p>
        <p className="mt-1">{t("실제 이메일, 개인정보, 사용 중인 비밀번호 대신 아래 가상 예시를 사용해 주세요.")}</p>
        <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5">
          <dt className="font-semibold">{t("이메일")}</dt>
          <dd className="wrap-anywhere">piston.demo.fixture+preview@gsm.hs.kr</dd>
          <dt className="font-semibold">{t("아이디")}</dt>
          <dd>pistonDemo</dd>
          <dt className="font-semibold">{t("비밀번호")}</dt>
          <dd>DemoOnly24!</dd>
        </dl>
      </DemoNotice>
      {!isRegistrationAvailable && (
        <p role="status" className="text-sm text-gray-600">{t("회원가입 서비스 준비 중입니다. 현재 가입 및 인증코드 발송을 이용할 수 없습니다.")}</p>
      )}
      <fieldset
        disabled={pendingAction !== null || isSignupComplete}
        className="min-w-0 space-y-5"
        aria-busy={pendingAction !== null}
        aria-describedby={isMockMode ? "register-mock-limitations" : undefined}
      >
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <label htmlFor="register-email" className="font-medium text-[#171717]">{t("이메일")}</label>
            {emailTouched && !emailValid && email.length > 0 && (
              <span className="text-[11px] text-red-500 font-medium">{t("올바른 이메일 형식이 아닙니다.")}</span>
            )}
          </div>
          <p id="register-email-description" className="text-xs text-gray-600">{t("@gsm.hs.kr 또는 @gmail.com 이메일을 사용할 수 있습니다.")}</p>
          <div className="flex min-w-0 gap-2">
            <input
              id="register-email"
              type="email"
              aria-describedby={isMockMode ? "register-email-description register-mock-limitations" : "register-email-description"}
              placeholder={isMockMode ? t("데모 이메일을 입력해 주세요.") : t("이메일을 입력해 주세요.")}
              value={email}
              onBlur={() => setEmailTouched(true)}
              onChange={(e) => {
                setEmail(e.target.value);
                setEmailTouched(true);
              }}
              className={`min-w-0 flex-1 h-12 px-4 border rounded-md transition-colors focus:outline-none ${
                emailTouched && !emailValid && email.length > 0
                  ? "border-red-400 bg-red-50/10 focus:border-red-500"
                  : "border-gray-300 bg-gray-50/50 focus:border-blue-500"
              }`}
            />
            <button
              type="button"
              onClick={handleEmailAuth}
              disabled={isMockMode || !emailValid || !isRegistrationAvailable}
              className={`w-20 h-12 text-white rounded-md font-medium transition-colors ${
                !isMockMode && emailValid
                  ? "bg-blue-600 hover:bg-blue-700 cursor-pointer shadow-sm"
                  : "bg-gray-300 cursor-not-allowed"
              }`}
            >
              {pendingAction === "send" ? t("요청 중...") : t("인증")}
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <label htmlFor="register-auth-code" className="font-medium text-[#171717]">{t("인증번호")}</label>
            {invalidAuthCode && (
              <span id="register-code-error" className="text-[11px] text-red-500 font-medium">{t("인증번호는 숫자 6자리로 입력해 주세요.")}</span>
            )}
          </div>
          <div className="flex min-w-0 gap-2">
            <div className="relative flex-1">
              <input
                id="register-auth-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                aria-invalid={invalidAuthCode}
                aria-describedby={invalidAuthCode ? "register-code-error" : undefined}
                disabled={isMockMode}
                placeholder={t("인증번호 6자리를 입력해 주세요.")}
                value={authCode}
                onChange={(e) => handleAuthCodeChange(e.target.value)}
                className={`w-full h-12 pl-4 pr-16 border rounded-md transition-colors focus:outline-none disabled:cursor-not-allowed disabled:text-gray-500 ${
                  invalidAuthCode
                    ? "border-red-400 bg-red-50/10 focus:border-red-500"
                    : "border-gray-300 bg-gray-50/50 focus:border-blue-500"
                }`}
              />
            </div>
          </div>
          {!isMockMode && (
            <p className="rounded-md bg-blue-50 px-3 py-2 text-xs leading-5 text-blue-800">{t("인증 메일이 안 보이면")}{" "}<strong className="font-semibold">{t("스팸함")}</strong>{t("을 확인해 주세요. 스팸함에 있으면 ‘스팸 아님’을 눌러 주세요.")}</p>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <label htmlFor="register-id" className="font-medium text-[#171717]">{t("아이디")}</label>
            {idTouched && !idValid && id.length > 0 && (
              <span className="text-[11px] text-red-500 font-medium">{t("올바른 아이디 형식이 아닙니다.")}</span>
            )}
          </div>
          <div id="register-id-policy" className="space-y-1.5">
            <p className="text-xs text-gray-600">{t("영문·숫자 4~12자")}</p>
            <InputRules rules={getIdRules(id)} />
          </div>
          <div className="relative">
            <input
              id="register-id"
              type="text"
              aria-describedby="register-id-policy"
              aria-invalid={idTouched && !idValid && id.length > 0}
              maxLength={12}
              placeholder={t("아이디를 입력해 주세요.")}
              value={id}
              onBlur={() => setIdTouched(true)}
              onChange={(e) => {
                setId(e.target.value);
                setIdTouched(true);
              }}
              className={`w-full h-12 pl-4 pr-16 border rounded-md transition-colors focus:outline-none ${
                idTouched && !idValid && id.length > 0
                  ? "border-red-400 bg-red-50/10 focus:border-red-500"
                  : "border-gray-300 bg-gray-50/50 focus:border-blue-500"
              }`}
            />
            <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs text-gray-400 font-medium">
              {id.length} / 12
            </span>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <label htmlFor="register-password" className="font-medium text-[#171717]">{t("비밀번호")}</label>
          </div>
          <div id="register-password-policy" className="space-y-1.5">
            <p className={passwordTouched && !passwordValid && password.length > 0
              ? "text-xs font-medium text-red-500" : "text-xs text-gray-600"}>
              {ACCOUNT_PASSWORD_GUIDANCE}
            </p>
            <InputRules rules={getAccountPasswordRules(password)} />
          </div>
          <div className="relative">
            <input
              id="register-password"
              aria-describedby="register-password-policy"
              aria-invalid={passwordTouched && !passwordValid && password.length > 0}
              type={showPassword ? "text" : "password"}
              placeholder={t("비밀번호를 입력해 주세요.")}
              value={password}
              onBlur={() => setPasswordTouched(true)}
              onChange={(e) => {
                setPassword(limitAccountPasswordInput(e.target.value));
                setPasswordTouched(true);
              }}
              className={`w-full h-12 pl-4 pr-24 border rounded-md transition-colors focus:outline-none ${
                passwordTouched && !passwordValid && password.length > 0
                  ? "border-red-400 bg-red-50/10 focus:border-red-500"
                  : "border-gray-300 bg-gray-50/50 focus:border-blue-500"
              }`}
            />
            <div className="absolute right-4 top-1/2 -translate-y-1/2 flex items-center gap-2">
              <button
                type="button"
                onClick={togglePasswordVisibility}
                aria-label={showPassword ? t("비밀번호 숨기기") : t("비밀번호 표시")}
                className="-m-2 p-2 text-gray-500 hover:text-gray-700 cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
              <span className="text-xs text-gray-400 font-medium select-none">
                {countValidatorCharacters(password)} / {MAX_ACCOUNT_PASSWORD_LENGTH}
              </span>
            </div>
          </div>
        </div>

        <button
          type="submit"
          disabled={isMockMode || !isFormValid || !isRegistrationAvailable}
          className={`w-full h-12 mt-4 rounded-md font-bold text-white transition-all ${
            !isMockMode && isFormValid
              ? "bg-blue-600 hover:bg-blue-700 cursor-pointer shadow-md"
              : "bg-gray-300 cursor-not-allowed"
          }`}
        >
          {pendingAction === "signup" ? t("가입 요청 중...") : t("회원가입")}
        </button>
      </fieldset>
      {requestError && <p role="alert" className="text-sm text-red-500">{requestError}</p>}
      {requestMessage && <p role="status" className="text-sm text-gray-600">{requestMessage}</p>}
      {isLoginRequired && <a href="/login" className="inline-block text-sm text-blue-600 underline">{t("로그인 화면으로 이동")}</a>}
    </form>
  );
}
