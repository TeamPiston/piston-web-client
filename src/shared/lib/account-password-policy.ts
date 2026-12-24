import { t } from "@/shared/i18n";
const MIN_ACCOUNT_PASSWORD_LENGTH = 8;
export const MAX_ACCOUNT_PASSWORD_LENGTH = 20;
const MAX_ACCOUNT_PASSWORD_INPUT_LENGTH = 32;
export const ACCOUNT_PASSWORD_GUIDANCE = t("비밀번호는 {0}~{1}자이며 특수문자를 1개 이상 포함해야 합니다.", MIN_ACCOUNT_PASSWORD_LENGTH, MAX_ACCOUNT_PASSWORD_LENGTH);

const PASSWORD_SPECIAL_CHARACTERS = "{}[]/?.,;:|)*~`!^-_+<>@#$%&\\=('\"";

// Match validator.js 13.15.35 isLength: surrogate pairs and presentation sequences count as one.
export function countValidatorCharacters(value: string) {
  const presentationSequences = value.match(/[^\uFE0E\uFE0F][\uFE0E\uFE0F]/g);
  return Array.from(value).length - (presentationSequences?.length ?? 0);
}

/** 입력란에 담을 길이만 제한한다. 이모지를 두 글자로 세는 maxLength 대신 화면의 글자 수와 같은 기준으로 자른다. */
export function limitAccountPasswordInput(value: string) {
  if (countValidatorCharacters(value) <= MAX_ACCOUNT_PASSWORD_INPUT_LENGTH) return value;
  // 한 글자는 최대 두 코드 포인트(문자 + 변형 선택자)이다.
  const characters = Array.from(value).slice(0, MAX_ACCOUNT_PASSWORD_INPUT_LENGTH * 2);
  while (countValidatorCharacters(characters.join("")) > MAX_ACCOUNT_PASSWORD_INPUT_LENGTH) characters.pop();
  return characters.join("");
}

export function getAccountPasswordRules(value: string) {
  const length = countValidatorCharacters(value);
  return [
    {
      label: t("{0}~{1}자", MIN_ACCOUNT_PASSWORD_LENGTH, MAX_ACCOUNT_PASSWORD_LENGTH),
      met: length >= MIN_ACCOUNT_PASSWORD_LENGTH && length <= MAX_ACCOUNT_PASSWORD_LENGTH,
    },
    {
      label: t("특수문자 1개 이상"),
      met: Array.from(value).some((character) => PASSWORD_SPECIAL_CHARACTERS.includes(character)),
    },
  ];
}

export function isValidAccountPassword(value: string) {
  return getAccountPasswordRules(value).every(({ met }) => met);
}
