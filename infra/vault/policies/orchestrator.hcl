# AppRole policy for the orchestrator: only the Redis password. It never sees the flag HMAC key
# (the API computes per-team flags and passes them in the job payload).
path "secret/data/flaghub/redis" { capabilities = ["read"] }
path "auth/token/renew-self"     { capabilities = ["update"] }
path "auth/token/lookup-self"    { capabilities = ["read"] }
