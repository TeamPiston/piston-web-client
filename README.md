This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## PISTON build modes

Set these public variables before running a build or starting development:

| Mode | Settings |
| --- | --- |
| Mock demo | `NEXT_PUBLIC_USE_MOCK=true`, `NEXT_PUBLIC_ENABLE_REGISTRATION_API=false`. No API base URL is required. |
| API | `NEXT_PUBLIC_USE_MOCK=false` (or unset), plus a `NEXT_PUBLIC_API_BASE_URL` such as `https://api.example.com/v1`. Set `NEXT_PUBLIC_ENABLE_REGISTRATION_API=true` only where registration is enabled. |

The API base URL must use HTTPS and contain no credentials, query, or fragment.
`next dev` also accepts explicit HTTP loopback addresses such as
`http://localhost:8080`. All `NEXT_PUBLIC_*` values are public. Keep secrets out of them.

### Mock 모드에는 화면 안내가 없어요

상단의 "데모 버전" 안내 문구는 2026-12-22에 제거했습니다. Mock 모드에서도 실제 화면과 똑같이
보이지만 **서버 연동과 3D 프린터 출력은 동작하지 않습니다.** 현재 모드는 화면이 아니라
`NEXT_PUBLIC_USE_MOCK` 값으로 확인하세요.

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
