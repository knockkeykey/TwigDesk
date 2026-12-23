export const FEEDBACK_GATEWAY = 'https://twigdesk-feedback.netlify.app';
const pages = 'https://twigdesk-feedback.pages.dev';
const worker = 'https://tabspace-feedback.knockkeykey.workers.dev';

type RequestOptions<T> = {
  path: '/submit' | '/status' | '/analytics';
  body?: string;
  key?: string;
  readReceipt: (value: unknown) => T | undefined;
  fetchFn?: typeof fetch;
  endpoint?: string;
  canRetry?: () => boolean;
};

// Try each route at most once, in order. Keep the same body, feedback credential and event UUIDs.
export async function postWithFallback<T>({
  path, body, key, readReceipt, fetchFn = fetch, endpoint, canRetry,
}: RequestOptions<T>) {
  const primary = FEEDBACK_GATEWAY + path;
  const send = async (url: string) => {
    const res = await fetchFn(url, {
      method: 'POST', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'application/json', ...(key ? { 'X-Feedback-Key': key } : {}) },
      body,
      signal: AbortSignal.timeout(path === '/submit' ? 15_000 : 10_000),
    });
    const receipt = res.ok ? readReceipt(await res.json().catch(() => null)) : undefined;
    return { status: res.status, receipt };
  };

  // An explicitly configured test or alternate endpoint must never reach production.
  if (endpoint !== undefined && endpoint !== primary) return send(endpoint);
  for (const url of [primary, pages + path]) {
    try {
      const result = await send(url);
      const { status, receipt } = result;
      // Respect validation, authorization and rate limits. A paused or missing gateway
      // can return a payment error, a 404 page, or even HTML with a successful status.
      if (receipt !== undefined || (status >= 400 && status < 500 && ![402, 404, 408].includes(status))) {
        return result;
      }
    } catch {
      // Network failures, redirects and timeouts have no usable receipt.
    }
    if (canRetry && !canRetry()) return { status: 0, receipt: undefined };
  }
  return send(worker + path);
}
