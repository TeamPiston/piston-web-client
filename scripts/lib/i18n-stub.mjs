/** 회귀 테스트에서 쓰는 한국어 고정 번역 함수. src/shared/i18n의 ko 동작과 같다. */
export const i18n = {
  t: (message, ...values) => message.replace(/\{(\d+)\}/g, (match, index) =>
    Number(index) in values ? String(values[Number(index)] ?? "") : match),
  getLocale: () => "ko",
  getDateLocale: () => "ko-KR",
};
