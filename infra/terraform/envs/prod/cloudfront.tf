# 本番フロント配信 CloudFront（E3RXKAXCTDAFOI / photlas.jp）
# 既定=S3(OAC), /api/*・/tags/*・/photo-viewer/*=ALB。#136 §9・#58 §6 のビヘイビアを含む。
# マネージドポリシーは data source 参照。ALB DNS・CloudFront 証明書は shared の remote state。
# S3 オリジンドメインは account_id(data source) から構成（ハードコード回避・決定 E）。

data "aws_cloudfront_cache_policy" "caching_optimized" {
  name = "Managed-CachingOptimized"
}

data "aws_cloudfront_cache_policy" "caching_disabled" {
  name = "Managed-CachingDisabled"
}

data "aws_cloudfront_origin_request_policy" "cors_s3" {
  name = "Managed-CORS-S3Origin"
}

data "aws_cloudfront_origin_request_policy" "all_viewer" {
  name = "Managed-AllViewer"
}

# ===== メンテ用 CloudFront Function（コードは運用トグル → ignore_changes）=====
# すでに AWS にある関数（scripts/setup-maintenance-function.sh で作成）を state に取り込む。
# 取り込み（apply）が済んだら、この import ブロックは消す（関数がない状態で plan すると失敗するため）。
import {
  to = aws_cloudfront_function.frontend
  id = "photlas-frontend-fn-prod"
}

resource "aws_cloudfront_function" "frontend" {
  name    = "photlas-frontend-fn-prod"
  runtime = "cloudfront-js-2.0"
  comment = "maintenance"
  publish = true

  # 実体のコードは maintenance-on/off.sh が差し替えるため ignore_changes で無視する。
  # ここはリソース再作成時のみ使われる最小 passthrough。
  code = <<-EOT
    function handler(event) {
      return event.request;
    }
  EOT

  # publish は import で読み戻されない TF メタ項目（API 属性ではない）。実体は常に publish 済みのため無視する。
  lifecycle {
    ignore_changes = [code, comment, publish]
  }
}

# ===== CloudFront で一切ためない API（Spec#182）=====
# 答えが Cookie や IP アドレスで変わるが、photlas-api の決まりはそれを見分けない。
# ふだんは API の no-store で守られるが、サーバーが止まっていると、別の人の応答が返ることがある。
# 足すときは、本番・ステージングの両方と、確認用の scripts/verify-cloudfront-cache.sh に足す。
locals {
  # /api/v1/auth/* は、ためてよい API が後から増えても、まとめてためない（Spec#182 の決定）
  uncached_api_paths = [
    "/api/v1/auth/*",         # Google・LINE ログインの入口は、Cookie で人を見分ける
    "/api/v1/geo/my-country", # 今いる国は、IP アドレスで決まる
  ]
}

# ===== frontend ディストリビューション（E3RXKAXCTDAFOI / photlas.jp）=====
# 全ビヘイビアにメンテ Function を関連付ける。外すと、メンテナンス画面もアプリ向けの応答（Spec#163）も出なくなる。
resource "aws_cloudfront_distribution" "frontend" {
  enabled             = true
  is_ipv6_enabled     = true
  comment             = "Photlas Frontend Production"
  aliases             = ["photlas.jp"]
  default_root_object = "index.html"
  price_class         = "PriceClass_200"
  http_version        = "http2"

  origin {
    origin_id                = "S3-photlas-frontend-prod"
    domain_name              = "photlas-frontend-prod-${data.aws_caller_identity.current.account_id}.s3.${var.region}.amazonaws.com"
    origin_access_control_id = aws_cloudfront_origin_access_control.s3.id
  }

  origin {
    origin_id   = "ALB-photlas-prod"
    domain_name = data.terraform_remote_state.shared.outputs.alb_dns_name

    custom_origin_config {
      http_port                = 80
      https_port               = 443
      origin_protocol_policy   = "https-only"
      origin_ssl_protocols     = ["TLSv1.2"]
      origin_read_timeout      = 30
      origin_keepalive_timeout = 5
    }
  }

  default_cache_behavior {
    target_origin_id           = "S3-photlas-frontend-prod"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = data.aws_cloudfront_cache_policy.caching_optimized.id
    origin_request_policy_id   = data.aws_cloudfront_origin_request_policy.cors_s3.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.security.id

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.frontend.arn
    }
  }

  # 人によって違う応答は、ためない（Spec#182）。先に当てはまるよう、/api/* より前に置く
  dynamic "ordered_cache_behavior" {
    for_each = local.uncached_api_paths

    content {
      path_pattern               = ordered_cache_behavior.value
      target_origin_id           = "ALB-photlas-prod"
      viewer_protocol_policy     = "redirect-to-https"
      allowed_methods            = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
      cached_methods             = ["GET", "HEAD"]
      compress                   = true
      cache_policy_id            = data.aws_cloudfront_cache_policy.caching_disabled.id
      origin_request_policy_id   = data.aws_cloudfront_origin_request_policy.all_viewer.id
      response_headers_policy_id = aws_cloudfront_response_headers_policy.security.id

      function_association {
        event_type   = "viewer-request"
        function_arn = aws_cloudfront_function.frontend.arn
      }
    }
  }

  ordered_cache_behavior {
    path_pattern               = "/api/*"
    target_origin_id           = "ALB-photlas-prod"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = aws_cloudfront_cache_policy.api.id
    origin_request_policy_id   = data.aws_cloudfront_origin_request_policy.all_viewer.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.security.id

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.frontend.arn
    }
  }

  ordered_cache_behavior {
    path_pattern               = "/tags/*"
    target_origin_id           = "ALB-photlas-prod"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = aws_cloudfront_cache_policy.tags.id
    origin_request_policy_id   = data.aws_cloudfront_origin_request_policy.all_viewer.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.security.id

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.frontend.arn
    }
  }

  ordered_cache_behavior {
    path_pattern               = "/photo-viewer/*"
    target_origin_id           = "ALB-photlas-prod"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = data.aws_cloudfront_cache_policy.caching_optimized.id
    origin_request_policy_id   = data.aws_cloudfront_origin_request_policy.all_viewer.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.security.id

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.frontend.arn
    }
  }

  custom_error_response {
    error_code            = 403
    response_code         = 200
    response_page_path    = "/index.html"
    error_caching_min_ttl = 10
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    acm_certificate_arn      = data.terraform_remote_state.shared.outputs.acm_cloudfront_certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }
}
