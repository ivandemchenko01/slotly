export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
  ) {
    super(message);
  }
}
export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch('/api' + path, {
      ...options,
      headers: { 'Content-Type': 'application/json', 'X-Slotly': '1', ...options.headers },
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new ApiError('Не удалось связаться с сервисом. Проверьте интернет и повторите попытку.', 0);
  }
  const body = await response.json().catch(() => null);
  if (!response.ok)
    throw new ApiError(
      response.status === 429
        ? 'Слишком много попыток. Попробуйте через минуту.'
        : response.status >= 500
          ? 'Сервис временно недоступен. Повторите попытку.'
          : (body?.message ?? 'Не удалось выполнить действие'),
      response.status,
      body?.code,
    );
  return body as T;
}
