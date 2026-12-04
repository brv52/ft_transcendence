# AppRole policy for the terminal gateway: the Redis password (attackbox targets, single-use
# tickets, session counters) and the terminal ticket key it verifies. Nothing else.
path "secret/data/flaghub/redis"    { capabilities = ["read"] }
path "secret/data/flaghub/terminal" { capabilities = ["read"] }
path "auth/token/renew-self"        { capabilities = ["update"] }
path "auth/token/lookup-self"       { capabilities = ["read"] }
