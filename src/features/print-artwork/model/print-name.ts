import { countValidatorCharacters } from "@/shared/lib/account-password-policy";

export const MAX_PRINT_NAME_LENGTH = 100;

/** 출력 이름은 모델 제목에서 온다. 서버가 거절하는 줄바꿈·제어 문자를 빼고 100자까지만 남긴다. */
export function toPrintName(title: string) {
  const name = title.replace(/[\p{Cc}\u2028\u2029]+/gu, " ").trim();
  if (countValidatorCharacters(name) <= MAX_PRINT_NAME_LENGTH) return name;
  // 한 글자는 최대 두 코드 포인트(문자 + 변형 선택자)이다.
  const characters = Array.from(name).slice(0, MAX_PRINT_NAME_LENGTH * 2);
  while (countValidatorCharacters(characters.join("")) > MAX_PRINT_NAME_LENGTH) characters.pop();
  return characters.join("").trim();
}
