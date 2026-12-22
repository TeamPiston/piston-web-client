/**
 * 채팅에 쓴 말이 3D 모델 생성 요청인지 판단한다. 채팅 API는 글 답변만 하기 때문에
 * 화면에서 생성 API를 고른다. 생성은 비용이 드는 요청이라 확실한 요청만 생성으로 본다.
 */
export type CreateIntent = "chat" | "text" | "image" | "missing-subject";

const VERB = "(?:만들어|생성해|제작해|뽑아|모델링\\s*해|디자인\\s*해)";
const POLITE = new RegExp(VERB + "\\s*(?:줘(?!서)|주세요|주라|줄래|주실래|주시겠|줄\\s*수\\s*있)|(?:생성|제작|모델링)\\s*(?:부탁|해\\s*줘(?!서)|해\\s*주세요)");
const BARE = new RegExp("(?:" + VERB + "|만들어\\s*봐|생성해\\s*봐)[\\s.!~]*$");
const ENGLISH = /^(?:please\s+|(?:can|could) you\s+)*(?:make|create|generate|model|design)\b/i;
const QUESTION = /어떻게|방법|왜|뭘로|무엇으로|어디서|언제/;
const TEXT_RESULT = new RegExp(
  "(?:아이디어|이름|제목|설명|문구|글|목록|리스트|표|요약|계획|코드|질문|답변|이야기|프롬프트|\\b(?:list|name|idea|description|code|text))" +
  "(?:을|를|만|도|s)?(?:\\s*좀)?(?:\\s*\\d+\\s*개)?\\s*(?:만들|생성|제작|뽑|$)",
  "i",
);
// 무엇을 만들지 알려 주지 않는 말들. 이것만 있으면 생성하지 않고 되묻는다.
const FILLER = /^(?:3d|모델|모델링|파일|좀|한번|하나|한|번|개|이거|그거|저거|이걸|그걸|저걸|이것|그것|이|그|저|위|내용|아까|방금|바로|그냥|빨리|다시|새로|더|조금|크게|작게|예쁘게|똑같이|이대로|그대로|말한|대로|사진|이미지|그림|a|an|the|me|it|this|that|model|please|can|could|you|make|create|generate|design)(?:로|으로|을|를|도|만|의)*$/i;
const REQUEST_WORDS = new RegExp(VERB + "[\\s\\S]*$|(?:생성|제작|모델링)\\s*(?:부탁|해\\s*줘|해\\s*주세요)[\\s\\S]*$");

function isGenerationRequest(text: string) {
  if (QUESTION.test(text)) return false;
  if (ENGLISH.test(text)) return !/\b(?:list|name|idea|description|code|text)s?\b/i.test(text);
  return (POLITE.test(text) || BARE.test(text)) && !TEXT_RESULT.test(text);
}

function hasSubject(text: string) {
  return text.replace(REQUEST_WORDS, " ").split(/[\s,.!?~]+/).some((word) => word && !FILLER.test(word));
}

export function readCreateIntent(text: string, hasImage: boolean): CreateIntent {
  const message = text.trim();
  if (hasImage) return !message || isGenerationRequest(message) ? "image" : "chat";
  if (!isGenerationRequest(message)) return "chat";
  return hasSubject(message) ? "text" : "missing-subject";
}
