# syntax=docker/dockerfile:1.7
FROM alpine:3.20
RUN apk add --no-cache openssl
COPY --chmod=0755 gen-certs.sh /usr/local/bin/gen-certs.sh
VOLUME /certs
ENTRYPOINT ["/usr/local/bin/gen-certs.sh"]
