import ReactMarkdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";

const components: Components = {
  h1: ({ children }) => <p className="text-base font-bold">{children}</p>,
  h2: ({ children }) => <p className="text-base font-bold">{children}</p>,
  h3: ({ children }) => <p className="font-bold">{children}</p>,
  h4: ({ children }) => <p className="font-bold">{children}</p>,
  h5: ({ children }) => <p className="font-bold">{children}</p>,
  h6: ({ children }) => <p className="font-bold">{children}</p>,
  ul: ({ children }) => <ul className="list-disc space-y-1 pl-5">{children}</ul>,
  ol: ({ children, start }) => <ol start={start} className="list-decimal space-y-1 pl-5">{children}</ol>,
  a: ({ children, href }) => (
    <a href={href} target="_blank" rel="noopener noreferrer" className="break-all text-[#4a6ee5] underline">
      {children}
    </a>
  ),
  blockquote: ({ children }) => <blockquote className="border-l-2 border-gray-300 pl-3 text-gray-600">{children}</blockquote>,
  pre: ({ children }) => (
    <pre className="overflow-x-auto rounded-lg bg-gray-100 p-3 text-xs leading-5 [&>code]:bg-transparent [&>code]:p-0">{children}</pre>
  ),
  code: ({ children }) => <code className="rounded bg-gray-100 px-1 py-0.5 font-mono text-[0.85em]">{children}</code>,
  table: ({ children }) => (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-xs">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border border-gray-200 bg-gray-50 px-2 py-1 font-semibold">{children}</th>,
  td: ({ children }) => <td className="border border-gray-200 px-2 py-1">{children}</td>,
};

// 챗봇 답변의 마크다운을 화면에 적용한다. HTML은 해석하지 않고, 외부 이미지는 불러오지 않는다.
export function ChatMarkdown({ content }: { content: string }) {
  return (
    <div className="space-y-2 break-words">
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks]} components={components} disallowedElements={["img"]}>
        {content}
      </ReactMarkdown>
    </div>
  );
}
