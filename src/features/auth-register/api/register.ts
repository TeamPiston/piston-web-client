import { apiClient } from "@/shared/api";

export interface SignupRequest {
  email: string;
  id: string;
  password: string;
  code: string;
}

export interface SendVerificationCodeRequest {
  email: string;
}

const options = {
  skipAuth: true,
  decode(_body: unknown, status: number) {
    if (status !== 204) throw new Error("Unexpected registration response");
  },
} as const;

// The registration form maps its authCode field to this API's code field.
export async function signup(request: SignupRequest): Promise<void> {
  const { email, id, password, code } = request;
  await apiClient.post<unknown>("/signup", { email, id, password, code }, options);
}

export async function sendVerificationCode(request: SendVerificationCodeRequest): Promise<void> {
  await apiClient.post<unknown>("/send", { email: request.email }, options);
}
