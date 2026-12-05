# lab-corp-breach / web: DMZ-facing portal (LFI + SSRF + SSTI). Also carries the client tools the
# player uses to pivot: psql (reach db) and ssh (reach admin).
FROM python:3.12-slim
ARG DEBIAN_FRONTEND=noninteractive
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends \
      postgresql-client openssh-client util-linux \
    && rm -rf /var/lib/apt/lists/* \
    && pip install --no-cache-dir flask==3.0.3 jinja2==3.1.4 \
    && useradd -r -s /usr/sbin/nologin www-data 2>/dev/null || true
WORKDIR /app
COPY app/app.py app/README.txt /app/
COPY --chmod=0755 app/entrypoint.sh /usr/local/sbin/entrypoint
EXPOSE 80
ENTRYPOINT ["/usr/local/sbin/entrypoint"]
