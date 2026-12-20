# Written for TF216 (chant #5679).
# TF216: one warning. The distribution has no web_acl_id.

resource "aws_cloudfront_distribution" "open" {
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
