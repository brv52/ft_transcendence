# syntax=docker/dockerfile:1.7
# FlagHub attackbox: the team's in-browser Linux box (§B5.1). ttyd serves a login shell on
# $TTYD_PORT under $TTYD_BASE with a per-box basic-auth credential; only the terminal gateway can
# reach it (fh-term-<team> network), and the box itself has no route to the internet.
FROM debian:bookworm-slim

# ttyd is not packaged for bookworm: the upstream static build, pinned by checksum.
ARG TTYD_VERSION=1.7.7
ARG TARGETARCH
ADD --checksum=sha256:8a217c968aba172e0dbf3f34447218dc015bc4d5e59bf51db2f2cd12b7be4f55 \
    https://github.com/tsl0922/ttyd/releases/download/${TTYD_VERSION}/ttyd.x86_64 /tmp/ttyd.amd64
ADD --checksum=sha256:b38acadd89d1d396a0f5649aa52c539edbad07f4bc7348b27b4f4b7219dd4165 \
    https://github.com/tsl0922/ttyd/releases/download/${TTYD_VERSION}/ttyd.aarch64 /tmp/ttyd.arm64
RUN install -m 0755 "/tmp/ttyd.${TARGETARCH:-amd64}" /usr/local/bin/ttyd && rm -f /tmp/ttyd.*

ARG DEBIAN_FRONTEND=noninteractive
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends \
      bash sudo ca-certificates less vim-tiny jq \
      nmap netcat-openbsd socat curl wget iproute2 iputils-ping dnsutils \
      openssh-client sshpass \
      python3 python3-requests \
      sqlite3 mariadb-client postgresql-client redis-tools \
    && rm -rf /var/lib/apt/lists/*

# pwntools is left out: it would push the image past the 600 MB budget (§B5.1). Solvers and
# players get Python 3 with requests, plus socat/nc for raw sockets.
RUN useradd -m -s /bin/bash -u 1000 hacker \
    && echo 'hacker ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/hacker \
    && chmod 0440 /etc/sudoers.d/hacker
COPY --chmod=0755 entrypoint.sh /usr/local/bin/entrypoint
COPY --chown=hacker:hacker bashrc /home/hacker/.bashrc

USER hacker
WORKDIR /home/hacker
ENV TTYD_PORT=7681 TTYD_USER=hacker TTYD_BASE=/
EXPOSE 7681
ENTRYPOINT ["/usr/local/bin/entrypoint"]
