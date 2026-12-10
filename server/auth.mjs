// 소유자 확인과 요청 출처 확인. HTTP 요청과 터미널 WebSocket이 같이 쓴다.
const LOCAL = ["localhost", "127.0.0.1", "[::1]"];

// Host 헤더에서 포트를 뗀 이름. "[::1]:8790" → "[::1]"
export function hostnameOf(host = "") {
  const h = String(host);
  return h.startsWith("[") ? h.slice(0, h.indexOf("]") + 1) : h.split(":")[0];
}

// 로컬 호스트에서 직접 부른 게 아니면 Tailscale 소유자 계정이어야 한다. 괜찮으면 null.
export function ownerError(req) {
  const h = req.headers;
  const local = LOCAL.includes(hostnameOf(h.host));
  if (
    (!local || h["x-forwarded-for"] || h["tailscale-user-login"]) &&
    (!process.env.SOLOS_OWNER_LOGIN ||
      h["tailscale-user-login"] !== process.env.SOLOS_OWNER_LOGIN)
  )
    return "solos 소유자 계정으로 Tailscale에 연결해 주세요.";
  return null;
}

// 다른 사이트에서 보낸 요청을 막는다. requireOrigin이면 Origin 헤더가 꼭 있어야 한다
// (브라우저는 WebSocket에 항상 Origin을 붙인다). 괜찮으면 null.
export function originError(req, requireOrigin = false) {
  const origin = req.headers.origin;
  if (origin) {
    try {
      if (new URL(origin).host !== req.headers.host)
        return "허용되지 않은 요청 출처입니다.";
    } catch {
      return "요청 출처가 올바르지 않습니다.";
    }
  } else if (requireOrigin) return "요청 출처가 없습니다.";
  if (req.headers["sec-fetch-site"] === "cross-site")
    return "외부 사이트의 요청은 허용하지 않습니다.";
  return null;
}
