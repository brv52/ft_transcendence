# lab-corp-breach / admin (security: machine): internal host. ops logs in with the SSH key looted
# from db; privesc is a root cron job running a world-writable script.
FROM debian:bookworm-slim
ARG DEBIAN_FRONTEND=noninteractive
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends \
      openssh-server cron supervisor \
    && rm -rf /var/lib/apt/lists/* \
    && useradd -m -s /bin/bash ops \
    && mkdir -p /run/sshd /opt/backup && ssh-keygen -A \
    && sed -i -e 's/^#\?PasswordAuthentication .*/PasswordAuthentication no/' \
              -e 's/^#\?PermitRootLogin .*/PermitRootLogin no/' /etc/ssh/sshd_config
COPY --chown=ops:ops --chmod=0600 ops_key.pub /home/ops/.ssh/authorized_keys
COPY --chmod=0777 backup.sh /opt/backup/backup.sh
COPY --chmod=0644 root-cron /etc/cron.d/backup
COPY supervisord.conf /etc/supervisor/supervisord.conf
COPY --chmod=0755 entrypoint.sh /usr/local/sbin/entrypoint
RUN chown -R ops:ops /home/ops/.ssh && chmod 0700 /home/ops/.ssh
EXPOSE 22
ENTRYPOINT ["/usr/local/sbin/entrypoint"]
