// A small GitHub REST client for the gallery workflows: fetch + GITHUB_TOKEN.
// Everything from an issue goes in JSON bodies, never through a shell.

const API = process.env.GITHUB_API_URL ?? 'https://api.github.com';

export function github(token) {
  return async function call(method, path, body) {
    const response = await fetch(`${API}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'bassfxgen-gallery',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`${method} ${path}: HTTP ${response.status} ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : null;
  };
}
