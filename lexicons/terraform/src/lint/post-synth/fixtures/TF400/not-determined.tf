# Written for TF400 (chant #5679).
# TF400: not determined. rotation_period comes from a variable.

variable "rotation_period" {
  type = string
}

resource "google_kms_crypto_key" "key" {
  name            = "orders"
  key_ring        = "projects/p/locations/global/keyRings/r"
  rotation_period = var.rotation_period
}
