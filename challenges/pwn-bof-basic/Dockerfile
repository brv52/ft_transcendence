# pwn-bof-basic: the binary prints the FLAG env var from win(); nothing secret is baked in.
FROM alpine:3.20 AS build
RUN apk add --no-cache gcc musl-dev
COPY src/vuln.c /src/vuln.c
RUN gcc -O0 -fno-stack-protector -o /src/vuln /src/vuln.c

FROM alpine:3.20
RUN apk add --no-cache socat && adduser -D -H -u 10001 ctf
COPY --from=build /src/vuln /app/vuln
USER ctf
EXPOSE 1337
# One process per connection; -T closes idle connections.
CMD ["socat", "-T60", "TCP-LISTEN:1337,reuseaddr,fork", "EXEC:/app/vuln,stderr"]
