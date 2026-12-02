const EMAIL_PATTERN = /^[a-z0-9._%+-]+@(?:gsm\.hs\.kr|gmail\.com)$/i;
const ID_PATTERN = /^[a-zA-Z0-9]+$/;
const PASSWORD_SPECIAL_CHAR_PATTERN = /[\{\}\[\]\/?.,;:|\)*~`!^\-_+<>@\#$%&\\\=\(\'\"]/;

export function isValidEmail(email: string) {
  if (!EMAIL_PATTERN.test(email)) return false;

  const localPart = email.slice(0, email.indexOf("@"));
  return !localPart.startsWith(".") &&
    !localPart.endsWith(".") &&
    !localPart.includes("..") &&
    new TextEncoder().encode(localPart).byteLength <= 64;
}

export function isValidId(id: string) {
  return id.length >= 4 && id.length <= 12 && ID_PATTERN.test(id);
}

export const MIN_SIGNUP_PASSWORD_LENGTH = 8;
export const MAX_SIGNUP_PASSWORD_LENGTH = 20;

export function isValidPassword(password: string) {
  // The server's minimum counts surrogate pairs and presentation sequences as one.
  const presentationSequences = password.match(/[^\uFE0E\uFE0F][\uFE0E\uFE0F]/gu);
  const characterCount = Array.from(password).length - (presentationSequences?.length ?? 0);

  return (
    characterCount >= MIN_SIGNUP_PASSWORD_LENGTH &&
    password.length <= MAX_SIGNUP_PASSWORD_LENGTH &&
    PASSWORD_SPECIAL_CHAR_PATTERN.test(password)
  );
}
