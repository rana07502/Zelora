import { handleSendVerificationCode, type ApiRequest, type ApiResponse } from '../_lib/verification.js';

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  await handleSendVerificationCode(req, res);
}
