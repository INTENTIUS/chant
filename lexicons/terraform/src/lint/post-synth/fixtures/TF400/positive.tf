# Written for TF400 (chant #5679).
# TF400: two warnings. google_kms_crypto_key.unset has no rotation_period;
# google_kms_crypto_key.empty sets it to the empty string.

resource "google_kms_crypto_key" "unset" {
  name     = "orders"
  key_ring = "projects/p/locations/global/keyRings/r"
}

resource "google_kms_crypto_key" "empty" {
  name            = "logs"
  key_ring        = "projects/p/locations/global/keyRings/r"
  rotation_period = ""
}
