"use client";

import { t } from "@/shared/i18n";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/entities/session";
import { ApiError, getServerMessage, readServerMessage } from "@/shared/api";
import { useMountedRef } from "@/shared/lib";
import { isValidAccountPassword } from "@/shared/lib/account-password-policy";
import { isMockModeEnabled } from "@/shared/mock/mock-data";
import { sendVerificationCode, signup } from "../api/register";
import { isValidEmail, isValidId, isValidVerificationCode } from "./validation";

const registrationErrors = {
  send: {
    get 400() { return t("이메일 주소가 올바른지 확인해 주세요."); },
    get 409() { return t("이미 가입된 이메일입니다. 로그인하거나 계정 찾기를 이용해 주세요."); },
  },
  signup: {
    get 400() { return t("입력 정보를 확인해 주세요."); },
    get 401() { return t("인증코드가 올바르지 않거나 만료되었습니다. 코드를 확인하거나 다시 발송해 주세요."); },
    get 409() { return t("이미 사용 중인 이메일 또는 아이디가 있습니다."); },
  },
} satisfies Record<"send" | "signup", Record<number, string>>;

// 다시 발송하는 방법까지 알려 주는 화면 문구를 대신 쓴다.
const CODE_MISMATCH_MESSAGE = "인증코드가 일치하지 않거나 만료되었습니다.";

function getRegistrationError(error: unknown, action: keyof typeof registrationErrors) {
  if (error instanceof ApiError) {
    if (error.kind === "network") return t("서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.");
    // 서버는 인증코드를 여러 번 틀려 폐기한 것도 401로 알린다.
    if ([400, 401, 429].includes(error.status) && readServerMessage(error) !== CODE_MISMATCH_MESSAGE) {
      const serverMessage = getServerMessage(error);
      if (serverMessage) return serverMessage;
    }
    if (error.status === 429) return t("요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.");
    const messages: Readonly<Partial<Record<number, string>>> = registrationErrors[action];
    const message = messages[error.status];
    if (message) return message;
  }
  return action === "send"
    ? t("인증코드 발송 요청을 완료하지 못했습니다. 잠시 후 다시 시도해 주세요.")
    : t("회원가입을 완료하지 못했습니다. 잠시 후 다시 시도해 주세요.");
}

export function useRegisterForm() {
  const router = useRouter();
  const { loginWithCredentials } = useAuth();
  const [email, updateEmail] = useState("");
  const [authCode, setAuthCode] = useState("");
  const [id, updateId] = useState("");
  const [password, updatePassword] = useState("");

  const [showPassword, setShowPassword] = useState(false);

  const [emailTouched, setEmailTouched] = useState(false);
  const [authError, setAuthError] = useState(false);
  const [idTouched, setIdTouched] = useState(false);
  const [passwordTouched, setPasswordTouched] = useState(false);
  const [timerStr] = useState("0:00");
  const [pendingAction, setPendingAction] = useState<"send" | "signup" | null>(null);
  const [requestError, setRequestError] = useState("");
  const [requestMessage, setRequestMessage] = useState("");
  const [isSignupComplete, setIsSignupComplete] = useState(false);
  const [isLoginRequired, setIsLoginRequired] = useState(false);
  const loginRef = useRef<AbortController | null>(null);
  const activeRequestRef = useRef<{ action: "send" | "signup"; valid: boolean } | null>(null);
  const signupCompleteRef = useRef(false);
  const authCodeRef = useRef("");
  const mountedRef = useMountedRef();
  const isMockMode = isMockModeEnabled();
  const isRegistrationAvailable = isMockMode ||
    process.env.NEXT_PUBLIC_ENABLE_REGISTRATION_API === "true";

  useEffect(() => {
    setPendingAction(activeRequestRef.current?.action ?? null);
    setAuthCode(authCodeRef.current);
    // A sent POST can still complete on the server. Invalidate UI delivery but
    // keep ownership until it settles, including during effect reconnection.
    return () => {
      const request = activeRequestRef.current;
      if (request) request.valid = false;
      // A send that outlives this screen may already have replaced its code.
      if (request?.action === "send") authCodeRef.current = "";
      loginRef.current?.abort();
    };
  }, []);

  const updateAuthCode = (value: string) => {
    authCodeRef.current = value;
    setAuthCode(value);
    setAuthError(false);
  };

  const resetFeedback = () => {
    if (activeRequestRef.current !== null) return false;
    setRequestError("");
    setRequestMessage("");
    setIsSignupComplete(false);
    setIsLoginRequired(false);
    signupCompleteRef.current = false;
    return true;
  };

  const setEmail = (value: string) => {
    if (!resetFeedback()) return;
    updateEmail(value);
    if (!isMockMode) updateAuthCode("");
  };
  const setId = (value: string) => {
    if (resetFeedback()) updateId(value);
  };
  const setPassword = (value: string) => {
    if (resetFeedback()) updatePassword(value);
  };

  const normalizedEmail = email.trim();
  const emailValid = isValidEmail(normalizedEmail);
  const idValid = isValidId(id);
  const passwordValid = isValidAccountPassword(password);
  const authCodeValid = isValidVerificationCode(authCode);
  const isFormValid = emailValid && idValid && passwordValid && authCodeValid && !authError;

  const handleEmailAuth = async () => {
    if (!mountedRef.current || activeRequestRef.current !== null || signupCompleteRef.current) return;
    setEmailTouched(true);
    if (!emailValid) return;
    if (isMockMode) return;
    if (!isRegistrationAvailable) return;

    const request = { action: "send" as const, valid: true };
    activeRequestRef.current = request;
    setPendingAction("send");
    setRequestError("");
    setRequestMessage("");
    try {
      await sendVerificationCode({ email: normalizedEmail });
      if (mountedRef.current && request.valid && activeRequestRef.current === request) {
        updateAuthCode("");
        setRequestMessage(t("인증코드 발송 요청이 접수되었습니다. 이메일을 확인해 주세요."));
      }
    } catch (error) {
      if (mountedRef.current && request.valid && activeRequestRef.current === request) {
        const message = getRegistrationError(error, "send");
        const rejectedBeforeIssuing = error instanceof ApiError && error.kind === "http" &&
          [400, 409, 429].includes(error.status);
        if (rejectedBeforeIssuing) {
          setRequestError(message);
        } else {
          // A delivery or transport failure may happen after the server replaces the code.
          updateAuthCode("");
          setRequestError(message + t(" 발송 여부를 확인할 수 없습니다. 가장 최근 이메일을 확인하거나 다시 발송해 주세요."));
        }
      }
    } finally {
      if (activeRequestRef.current === request) {
        activeRequestRef.current = null;
        if (mountedRef.current) {
          setPendingAction(null);
          if (!request.valid) setRequestError(t("화면 상태가 변경되어 이전 요청 결과를 표시할 수 없습니다. 이메일을 확인해 주세요."));
        }
      }
    }
  };

  const handleAuthConfirm = () => {
    if (isMockMode) setAuthError(true);
  };

  const handleAuthCodeChange = (value: string) => {
    if (!resetFeedback()) return;
    updateAuthCode(value);
  };

  const togglePasswordVisibility = () => {
    setShowPassword((prev) => !prev);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!mountedRef.current || activeRequestRef.current !== null || signupCompleteRef.current) return;
    // The send lock can be released before React commits the cleared input.
    if (!isFormValid || authCodeRef.current !== authCode) return;
    if (isMockMode) return;
    if (!isRegistrationAvailable) return;

    const request = { action: "signup" as const, valid: true };
    activeRequestRef.current = request;
    setPendingAction("signup");
    setRequestError("");
    setRequestMessage("");
    try {
      await signup({ email: normalizedEmail, id, password, code: authCode });
      if (mountedRef.current && request.valid && activeRequestRef.current === request) {
        signupCompleteRef.current = true;
        setIsSignupComplete(true);
        setRequestMessage(t("회원가입이 완료되었습니다. 로그인하는 중입니다."));

        // 가입은 끝났으므로 로그인 실패를 가입 실패로 알리지 않는다. 다시 시도는 로그인 화면에서 한다.
        const controller = new AbortController();
        loginRef.current = controller;
        const loggedIn = await loginWithCredentials({ id, password }, controller.signal).catch(() => false);
        loginRef.current = null;
        if (!mountedRef.current || !request.valid) return;
        if (loggedIn) {
          router.push("/feed");
        } else {
          setIsLoginRequired(true);
          setRequestMessage(t("회원가입이 완료되었습니다. 로그인 화면으로 이동해 주세요."));
        }
      }
    } catch (error) {
      if (mountedRef.current && request.valid && activeRequestRef.current === request) {
        setRequestError(getRegistrationError(error, "signup"));
      }
    } finally {
      if (activeRequestRef.current === request) {
        activeRequestRef.current = null;
        if (mountedRef.current) {
          setPendingAction(null);
          if (!request.valid) setRequestError(t("화면 상태가 변경되어 이전 요청 결과를 표시할 수 없습니다. 가입 여부를 확인해 주세요."));
        }
      }
    }
  };

  return {
    email,
    setEmail,
    emailTouched,
    setEmailTouched,
    emailValid,
    authCode,
    authCodeValid,
    authError,
    timerStr,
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
    handleAuthConfirm,
    handleSubmit,
    isMockMode,
    isRegistrationAvailable,
    pendingAction,
    requestError,
    requestMessage,
    isSignupComplete,
    isLoginRequired,
  };
}
