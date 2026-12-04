# syntax=docker/dockerfile:1.7
FROM hashicorp/vault:1.18
RUN apk add --no-cache jq openssl
COPY --chmod=0755 vault-init.sh /usr/local/bin/vault-init.sh
ENTRYPOINT ["/usr/local/bin/vault-init.sh"]
