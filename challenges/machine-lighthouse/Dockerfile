# machine-lighthouse (security: machine): web foothold -> keeper -> root.
# Flags arrive as FLAG_USER / FLAG_ROOT, are written to files by the entrypoint (as root) and never
# reach any running process: services start with an empty environment.
FROM debian:bookworm-slim
ARG DEBIAN_FRONTEND=noninteractive
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends \
      python3 python3-flask supervisor sudo openssh-server iputils-ping \
    && rm -rf /var/lib/apt/lists/*

# The keeper's password is part of the puzzle (leaked in a config backup), so it is static.
RUN useradd -m -s /bin/bash keeper \
    && echo 'keeper:Beacon-Keeper-1987' | chpasswd \
    && echo 'keeper ALL=(root) NOPASSWD: /usr/bin/find' > /etc/sudoers.d/keeper \
    && chmod 0440 /etc/sudoers.d/keeper \
    && mkdir -p /run/sshd && ssh-keygen -A \
    && sed -i -e 's/^#\?PasswordAuthentication .*/PasswordAuthentication yes/' \
              -e 's/^#\?PermitRootLogin .*/PermitRootLogin no/' /etc/ssh/sshd_config

COPY --chown=root:root app/ /var/www/app/
RUN chmod 0755 /var/www/app && chmod 0644 /var/www/app/*
COPY supervisord.conf /etc/supervisor/supervisord.conf
COPY --chmod=0755 entrypoint.sh /usr/local/sbin/entrypoint

EXPOSE 80 22
ENTRYPOINT ["/usr/local/sbin/entrypoint"]
