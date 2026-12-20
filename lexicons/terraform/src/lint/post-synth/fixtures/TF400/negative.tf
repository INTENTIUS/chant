# Written for TF400 (chant #5679).
# TF400: silent. The key rotates every 90 days.

resource "google_kms_crypto_key" "key" {
  name            = "orders"
  key_ring        = "projects/p/locations/global/keyRings/r"
  rotation_period = "7776000s"
}
