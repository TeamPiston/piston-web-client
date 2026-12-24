import { t } from "@/shared/i18n";
const EMAIL_PATTERN = /^[a-z0-9._%+-]+@(?:gsm\.hs\.kr|gmail\.com)$/i;
const ID_PATTERN = /^[a-zA-Z0-9]+$/;

export function isValidEmail(email: string) {
  if (!EMAIL_PATTERN.test(email)) return false;

  const localPart = email.slice(0, email.indexOf("@"));
  return !localPart.startsWith(".") &&
    !localPart.endsWith(".") &&
    !localPart.includes("..") &&
    new TextEncoder().encode(localPart).byteLength <= 64;
}

export function getIdRules(id: string) {
  return [
    { label: t("영문·숫자만"), met: ID_PATTERN.test(id) },
    { label: t("4~12자"), met: id.length >= 4 && id.length <= 12 },
  ];
}

export function isValidId(id: string) {
  return getIdRules(id).every(({ met }) => met);
}

export function isValidVerificationCode(code: string) {
  return /^[0-9]{6}$/.test(code);
}
