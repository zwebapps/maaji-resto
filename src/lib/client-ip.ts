/**
 * The client's IP, for rate-limit keys.
 *
 * Trust boundary: production runs behind Caddy (deploy/Caddyfile), which
 * REPLACES any inbound `X-Forwarded-For` with the TCP peer it saw, so the
 * leftmost XFF entry is the real client. Verified against production
 * 2026-12-12: rotating a client-supplied XFF still hit the 429.
 *
 * `CF-Connecting-IP` is different: Caddy passes it through untouched, so
 * without Cloudflare in front it is whatever the client typed. Trusting it
 * let anyone reset the per-IP login limit by sending a new value on every
 * attempt (also verified 2026-12-12). It is therefore read ONLY when
 * `TRUST_CF_CONNECTING_IP=1` says Cloudflare really sits in front — and
 * then Caddy must also be configured to accept requests only from
 * Cloudflare's ranges, or the header is spoofable again.
 *
 * Anywhere else (`pnpm dev`, a test) there is no proxy, and the stable
 * placeholder keeps limiter keys meaningful.
 */
export function clientIp(request: Request): string {
  if (process.env.TRUST_CF_CONNECTING_IP === "1") {
    const cf = request.headers.get("cf-connecting-ip");
    if (cf?.trim()) return cf.trim();
  }
  const xff = request.headers.get("x-forwarded-for");
  if (xff) {
    const [leftmost] = xff.split(",");
    if (leftmost?.trim()) return leftmost.trim();
  }
  return "0.0.0.0";
}
