FROM caddy:2.11-alpine
COPY frontend/dist/ /srv/
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY deploy/caddy-entrypoint.sh /usr/bin/polylogue-caddy-entry.sh
RUN sed -i 's/\r$//' /usr/bin/polylogue-caddy-entry.sh && chmod 0755 /usr/bin/polylogue-caddy-entry.sh
CMD ["/usr/bin/polylogue-caddy-entry.sh"]
