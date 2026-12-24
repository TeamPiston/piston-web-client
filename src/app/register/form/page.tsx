import { localizedTitle } from "@/shared/i18n/server";

export function generateMetadata() {
  return localizedTitle("회원가입");
}

export { default } from "@/pages/register-form";
