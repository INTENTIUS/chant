# Written for TF407 (chant #5679).
# TF407: not determined. The member and the ACL entity come from variables.

variable "member" {
  type = string
}

variable "entity" {
  type = string
}

resource "google_storage_bucket_iam_member" "viewer" {
  bucket = "site"
  role   = "roles/storage.objectViewer"
  member = var.member
}

resource "google_storage_bucket_acl" "acl" {
  bucket      = "site"
  role_entity = ["READER:${var.entity}"]
}
