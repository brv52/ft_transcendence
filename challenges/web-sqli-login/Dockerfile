# web-sqli-login: the flag is injected at runtime through the FLAG env var (never baked in).
FROM python:3.12-alpine
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
RUN pip install --no-cache-dir flask==3.0.3 \
    && adduser -D -H -u 10001 ctf
WORKDIR /app
COPY app/app.py .
USER ctf
EXPOSE 5000
CMD ["python", "app.py"]
