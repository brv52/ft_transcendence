ui            = false
disable_mlock = false

storage "file" {
  path = "/vault/file"
}

listener "tcp" {
  address         = "0.0.0.0:8200"
  tls_cert_file   = "/certs/server.crt"
  tls_key_file    = "/certs/vault.key"
  tls_min_version = "tls12"
}

api_addr          = "https://vault:8200"
default_lease_ttl = "1h"
max_lease_ttl     = "24h"
