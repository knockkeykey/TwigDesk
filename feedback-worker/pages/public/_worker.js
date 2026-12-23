const routes = new Set(['/submit', '/status', '/analytics']);

export default {
  async fetch(request, env) {
    const {pathname, search} = new URL(request.url);
    if (request.method !== 'POST' || search || !routes.has(pathname)) {
      return new Response(null, {status:404});
    }
    return env.FEEDBACK.fetch(request);
  }
};
