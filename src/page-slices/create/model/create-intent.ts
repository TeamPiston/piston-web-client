/**
 * 채팅에 쓴 말이 3D 모델 생성 요청인지 판단한다. 채팅 API는 글 답변만 하기 때문에
 * 화면에서 생성 API를 고른다. 생성은 비용이 드는 요청이라 확실한 요청만 생성으로 본다.
 */
export type CreateIntent = "chat" | "text" | "image" | "missing-subject";

const VERB = "(?:만들어|생성해|제작해|뽑아|모델링\\s*해|디자인\\s*해)";
const POLITE = new RegExp(VERB + "\\s*(?:줘(?!서)|주세요|주라|줄래|주실래|주시겠|줄\\s*수\\s*있)|(?:생성|제작|모델링)\\s*(?:부탁|해\\s*줘(?!서)|해\\s*주세요)");
const BARE = new RegExp("(?:" + VERB + "|만들어\\s*봐|생성해\\s*봐)[\\s.!~]*$");
const ENGLISH = /^(?:please\s+|(?:can|could) you\s+)*(?:make|create|generate|model|design)\b/i;
// 일본어는 띄어쓰기가 없어 요청 말과 흔한 말을 지우고 남는 것이 있는지로 대상을 판단한다.
const JAPANESE = /(?:作って|つくって|作成して|生成して|モデリングして|デザインして)(?:ください|下さい|くれ(?:る|ない)?|ほしい|欲しい)?[\s。.!！?？~〜]*$/;
const JAPANESE_QUESTION = /どうやって|方法|なぜ|どこで|いつ/;
const JAPANESE_TEXT_RESULT = /(?:アイデア|名前|タイトル|説明|文章|リスト|一覧|表|要約|計画|コード|質問|回答|物語|プロンプト)(?:を|も)?(?:\d+個)?(?:作って|つくって|作成して|生成して)/;
const JAPANESE_FILLER = /3Dモデル|3D|モデル|ファイル|これ|それ|あれ|この|その|あの|写真|画像|一つ|ひとつ|もう一度|すぐ|を|で|に|の|は|が|も|[\s。、.!！?？~〜]/g;
const QUESTION = /어떻게|방법|왜|뭘로|무엇으로|어디서|언제/;
const TEXT_RESULT = new RegExp(
  "(?:아이디어|이름|제목|설명|문구|글|목록|리스트|표|요약|계획|코드|질문|답변|이야기|프롬프트|\\b(?:list|name|idea|description|code|text))" +
  "(?:을|를|만|도|s)?(?:\\s*좀)?(?:\\s*\\d+\\s*개)?\\s*(?:만들|생성|제작|뽑|$)",
  "i",
);
// "구현·변환·바꿔"는 3D 모델이 아닌 일에도 쓰는 말이라, 3D로 만들라는 뜻이 분명할 때만 생성으로 본다.
const CONVERT_VERB = "(?:구현\\s*해|변환\\s*해|바꿔)";
const CONVERT = new RegExp(CONVERT_VERB + "\\s*(?:줘(?![서야도])|주세요|주라|줄래|주실래|주시겠|줄\\s*수\\s*있)|(?:구현|변환)\\s*부탁|" +
  CONVERT_VERB + "[\\s.!~]*$");
const MODEL_WORD = /3\s*d(?![a-z])|쓰리디|모델링/i;
// 사진이 없으면 "3D 모델로 구현해줘"처럼 3D 모델을 바로 가리킬 때만 인정한다.
const IMPLEMENT_MODEL = /(?:3\s*d|쓰리디|모델링)(?:\s*(?:모델링|모델|파일|형태))*\s*(?:으로|로|을|를)?\s*구현/i;
// 색·크기만 바꾸거나 글·프로그램을 만들라는 말은 3D 언급이 있어도 생성 요청이 아니다.
const OTHER_CHANGE = new RegExp(
  "(?:색깔|색상|색|크기|재질|배경|글씨|아이디어|이름|제목|설명|문구|글|목록|표|요약|코드|기능|화면|페이지|사이트|앱|게임|뷰어|프로그램)" +
  "(?:으로|로|을|를|만|도)?\\s*(?:좀\\s*)?" + CONVERT_VERB + "(?:\\s*(?:줘|주세요))?",
  "g",
);
// 무엇을 만들지 알려 주지 않는 말들. 이것만 있으면 생성하지 않고 되묻는다.
const FILLER = /^(?:3d|모델|모델링|파일|좀|한번|하나|한|번|개|이거|그거|저거|이걸|그걸|저걸|이것|그것|이|그|저|위|내용|아까|방금|바로|그냥|빨리|다시|새로|더|조금|크게|작게|예쁘게|똑같이|이대로|그대로|말한|대로|사진|이미지|그림|a|an|the|me|it|this|that|model|please|can|could|you|make|create|generate|design)(?:로|으로|을|를|도|만|의)*$/i;
const REQUEST_WORDS = new RegExp(VERB + "[\\s\\S]*$|" + CONVERT_VERB + "[\\s\\S]*$|(?:구현|변환)\\s*부탁[\\s\\S]*$|(?:생성|제작|모델링)\\s*(?:부탁|해\\s*줘|해\\s*주세요)[\\s\\S]*$");

function isConversionRequest(text: string, hasImage: boolean) {
  const request = text.replace(OTHER_CHANGE, " ");
  if (!CONVERT.test(request)) return false;
  if (!hasImage) return IMPLEMENT_MODEL.test(request);
  // "이 사진 구현해줘"처럼 사진 말고 다른 대상이 없으면 사진을 만들라는 뜻이다.
  return MODEL_WORD.test(request) || (/구현/.test(request) && !hasSubject(request));
}

function isGenerationRequest(text: string, hasImage: boolean) {
  if (QUESTION.test(text)) return false;
  if (JAPANESE.test(text)) return !JAPANESE_QUESTION.test(text) && !JAPANESE_TEXT_RESULT.test(text);
  if (ENGLISH.test(text)) return !/\b(?:list|name|idea|description|code|text)s?\b/i.test(text);
  return ((POLITE.test(text) || BARE.test(text)) && !TEXT_RESULT.test(text)) || isConversionRequest(text, hasImage);
}

function hasSubject(text: string) {
  if (JAPANESE.test(text)) return text.replace(JAPANESE, "").replace(JAPANESE_FILLER, "").length > 0;
  return text.replace(REQUEST_WORDS, " ").split(/[\s,.!?~]+/).some((word) => word && !FILLER.test(word));
}

export function readCreateIntent(text: string, hasImage: boolean): CreateIntent {
  const message = text.trim();
  if (hasImage) return !message || isGenerationRequest(message, true) ? "image" : "chat";
  if (!isGenerationRequest(message, false)) return "chat";
  return hasSubject(message) ? "text" : "missing-subject";
}
