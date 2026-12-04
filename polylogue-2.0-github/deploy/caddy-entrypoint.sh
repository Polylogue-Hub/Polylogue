#!/bin/sh
# 启动时决定是否启用网关门禁：
#   .env 里 GATEWAY_USER 与 GATEWAY_HASH 都非空 → 启用 Basic Auth 门禁（旧行为）；
#   否则 → 不启用，访问者直接进入 Polylogue 登录页。
set -eu

conf=/etc/caddy/gateway.caddy
if [ -n "${GATEWAY_USER:-}" ] && [ -n "${GATEWAY_HASH:-}" ]; then
	cat >"$conf" <<'CADDY'
	route {
		@need_gateway_auth {
			not header_regexp Cookie "(^|;\s*)pgw={$GATEWAY_TOKEN}(;|$)"
		}
		basic_auth @need_gateway_auth {
			{$GATEWAY_USER} {$GATEWAY_HASH}
		}
		header @need_gateway_auth +Set-Cookie "pgw={$GATEWAY_TOKEN}; Path=/; Max-Age=34560000; HttpOnly; Secure; SameSite=Lax"
	}
CADDY
	echo "gateway: basic auth enabled (user: ${GATEWAY_USER})"
else
	printf '%s\n' "# gateway disabled: GATEWAY_USER / GATEWAY_HASH not set" >"$conf"
	echo "gateway: disabled"
fi

exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
