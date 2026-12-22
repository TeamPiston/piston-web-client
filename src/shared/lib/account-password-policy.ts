const MIN_ACCOUNT_PASSWORD_LENGTH = 8;
export const MAX_ACCOUNT_PASSWORD_LENGTH = 20;
export const ACCOUNT_PASSWORD_GUIDANCE = `비밀번호는 ${MIN_ACCOUNT_PASSWORD_LENGTH}~${MAX_ACCOUNT_PASSWORD_LENGTH}자이며 특수문자를 1개 이상 포함해야 합니다.`;

const PASSWORD_SPECIAL_CHARACTERS = "{}[]/?.,;:|)*~`!^-_+<>@#$%&\\=('\"";

// Match validator.js 13.15.35 isLength: surrogate pairs and presentation sequences count as one.
export function countValidatorCharacters(value: string) {
  const presentationSequences = value.match(/[^\uFE0E\uFE0F][\uFE0E\uFE0F]/g);
  return Array.from(value).length - (presentationSequences?.length ?? 0);
}

export function getAccountPasswordRules(value: string) {
  const length = countValidatorCharacters(value);
  return [
    {
      label: `${MIN_ACCOUNT_PASSWORD_LENGTH}~${MAX_ACCOUNT_PASSWORD_LENGTH}자`,
      met: length >= MIN_ACCOUNT_PASSWORD_LENGTH && length <= MAX_ACCOUNT_PASSWORD_LENGTH,
    },
    {
      label: "특수문자 1개 이상",
      met: Array.from(value).some((character) => PASSWORD_SPECIAL_CHARACTERS.includes(character)),
    },
  ];
}

export function isValidAccountPassword(value: string) {
  return getAccountPasswordRules(value).every(({ met }) => met);
}
