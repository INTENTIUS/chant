# Written for TF216 (chant #5679).
# TF216: not determined. web_acl_id comes from a variable, which may be null.

variable "web_acl" {
  type    = string
  default = null
}

resource "aws_cloudfront_distribution" "var" {
  web_acl_id = var.web_acl

  enabled = true

  origin {
    domain_name = "orders-assets.s3.us-east-1.amazonaws.com"
    origin_id   = "assets"
  }

  default_cache_behavior {
    target_origin_id       = "assets"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = true
  }
}
