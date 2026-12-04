# AppRole policy for the API service: read its secrets, use the TOTP transit key, renew itself.
path "secret/data/flaghub/db"        { capabilities = ["read"] }
path "secret/data/flaghub/redis"     { capabilities = ["read"] }
path "secret/data/flaghub/jwt"       { capabilities = ["read"] }
path "secret/data/flaghub/flags"     { capabilities = ["read"] }
path "secret/data/flaghub/terminal"  { capabilities = ["read"] }
path "secret/data/flaghub/bootstrap" { capabilities = ["read"] }
path "transit/encrypt/totp"          { capabilities = ["update"] }
path "transit/decrypt/totp"          { capabilities = ["update"] }
path "auth/token/renew-self"         { capabilities = ["update"] }
path "auth/token/lookup-self"        { capabilities = ["read"] }
