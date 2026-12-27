# staging CloudFront（E33UFH77Q11V2Q=frontend / E2QUQ7UASG8U7W=test-cdn）
#
# - 共有ポリシー(OAC photlas-s3-oac / cache photlas-tags-ssr / RHP photlas-security-headers)は
#   prod state が所有するが account グローバル → staging からは data source で参照する。
# - メンテ用 Function(photlas-frontend-fn-test)は全ビヘイビアに常時関連付け。コードは
#   maintenance.js ⇔ passthrough.js を運用トグル(maintenance-on/off.sh)で差し替えるため
#   ignore_changes で TF 管理外にする（Lambda コードと同じ決定 G の考え方）。
# - ⚠ ドリフト: 現状 frontend の ALB オリジンは旧 ALB DNS(photlas-alb-758841980)を指しているが、
#   live な共有 ALB は photlas-alb-254780620。本 IaC 化の主旨（ドリフト解消）に従い、コードは
#   shared remote state の live ALB DNS を参照する。staging は apply しないため plan には
#   この1点だけ差分が出るが、冬眠解除時の apply で自動的に正しい ALB を指すよう自己修復する。

# ===== 共有/マネージドポリシー参照 =====
data "aws_cloudfront_cache_policy" "caching_optimized" {
  name = "Managed-CachingOptimized"
}

data "aws_cloudfront_cache_policy" "caching_disabled" {
  name = "Managed-CachingDisabled"
}

# /tags SSR 用カスタム cache policy（prod state 所有・account グローバル）
data "aws_cloudfront_cache_policy" "tags" {
  name = "photlas-tags-ssr"
}

data "aws_cloudfront_origin_request_policy" "cors_s3" {
  name = "Managed-CORS-S3Origin"
}

# セキュリティヘッダ用カスタム RHP（prod state 所有・account グローバル）
data "aws_cloudfront_response_headers_policy" "security" {
  name = "photlas-security-headers"
}

# 共有 OAC photlas-s3-oac（prod state 所有・staging frontend も参照）。id は staging.tfvars。
data "aws_cloudfront_origin_access_control" "s3_shared" {
  id = var.shared_s3_oac_id
}

# ===== /api 用キャッシュポリシー（Spec#182。本番の photlas-api と同じ中身）=====
# ためるかどうかは、API が返す Cache-Control に従う（最小 0 秒。指定がなければ、ためない）。
# 最大の時間は、サーバーが止まっているあいだに、期限の切れた応答を返してよい長さでもある（1時間）。
# Authorization を見分ける目印に入れるのは、API の指定を書き間違えても、ログイン中の人の応答をほかの人に返さないため。
# ためる公開の API は、画面が Authorization を付けずに呼ぶので、ログイン中の人も同じ応答を使い回せる。
# Origin を入れるのは、応答の CORS のヘッダーが、Web とアプリで違うため。
resource "aws_cloudfront_cache_policy" "api_test" {
  name        = "photlas-api-test"
  comment     = "Spec#182 /api: cache key = query + Origin + Authorization, TTL from origin Cache-Control only"
  default_ttl = 0
  max_ttl     = 3600
  min_ttl     = 0

  parameters_in_cache_key_and_forwarded_to_origin {
    enable_accept_encoding_gzip   = true
    enable_accept_encoding_brotli = true

    headers_config {
      header_behavior = "whitelist"
      headers {
        items = ["Authorization", "Origin"]
      }
    }
    cookies_config {
      cookie_behavior = "none"
    }
    query_strings_config {
      query_string_behavior = "all"
    }
  }
}

# サーバー（ALB）に渡す値の決まり（Spec#182。本番の photlas-alb と同じ中身）
# 見に来た人の値を、X-Forwarded-Prefix だけを除いて、すべて渡す（Host も、これまでどおり渡る）。
# このヘッダーを渡すと、サーバーがページの URL を作り替えてしまい、細工された応答がためられて、ほかの人にも返る。
# AWS が用意した、すべてを渡す決まり（AllViewer）には戻さない。
resource "aws_cloudfront_origin_request_policy" "alb_test" {
  name    = "photlas-alb-test"
  comment = "Spec#182 ALB: all viewer values except X-Forwarded-Prefix"

  headers_config {
    header_behavior = "allExcept"
    headers {
      items = ["X-Forwarded-Prefix"]
    }
  }
  cookies_config {
    cookie_behavior = "all"
  }
  query_strings_config {
    query_string_behavior = "all"
  }
}

# ===== staging cdn 専用 OAC（import 対象）=====
resource "aws_cloudfront_origin_access_control" "uploads_test" {
  name                              = "photlas-uploads-test-oac"
  description                       = "OAC for Photlas uploads test bucket"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# ===== メンテ用 CloudFront Function（コードは運用トグル → ignore_changes）=====
resource "aws_cloudfront_function" "frontend_test" {
  name    = "photlas-frontend-fn-test"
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
# 答えが Cookie や IP アドレスで変わるが、photlas-api-test の決まりはそれを見分けない。
# ふだんは API の no-store で守られるが、サーバーが止まっていると、別の人の応答が返ることがある。
# 足すときは、本番・ステージングの両方と、確認用の scripts/verify-cloudfront-cache.sh に足す。
locals {
  # /api/v1/auth/* は、ためてよい API が後から増えても、まとめてためない（Spec#182 の決定）
  uncached_api_paths = [
    "/api/v1/auth/*",         # Google・LINE ログインの入口は、Cookie で人を見分ける
    "/api/v1/geo/my-country", # 今いる国は、IP アドレスで決まる
  ]
}

# ===== frontend ディストリビューション（E33UFH77Q11V2Q / test.photlas.jp）=====
# 既定=S3(OAC), /api/*・/tags/*・/photo-viewer/*=ALB。全ビヘイビアにメンテ Function を関連付け。
resource "aws_cloudfront_distribution" "frontend_test" {
  enabled             = true
  is_ipv6_enabled     = true
  comment             = "Photlas Frontend Test"
  aliases             = ["test.photlas.jp"]
  default_root_object = "index.html"
  price_class         = "PriceClass_200"
  http_version        = "http2"

  origin {
    origin_id                = "S3-photlas-frontend-test"
    domain_name              = "photlas-frontend-test-${data.aws_caller_identity.current.account_id}.s3.${var.region}.amazonaws.com"
    origin_access_control_id = data.aws_cloudfront_origin_access_control.s3_shared.id
  }

  origin {
    origin_id   = "ALB-photlas-test"
    domain_name = data.terraform_remote_state.shared.outputs.alb_dns_name

    custom_origin_config {
      http_port                = 80
      https_port               = 443
      origin_protocol_policy   = "https-only"
      origin_ssl_protocols     = ["TLSv1.2"]
      origin_read_timeout      = 60
      origin_keepalive_timeout = 5
    }
  }

  default_cache_behavior {
    target_origin_id           = "S3-photlas-frontend-test"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = data.aws_cloudfront_cache_policy.caching_optimized.id
    response_headers_policy_id = data.aws_cloudfront_response_headers_policy.security.id

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.frontend_test.arn
    }
  }

  # 人によって違う応答は、ためない（Spec#182）。先に当てはまるよう、/api/* より前に置く
  dynamic "ordered_cache_behavior" {
    for_each = local.uncached_api_paths

    content {
      path_pattern               = ordered_cache_behavior.value
      target_origin_id           = "ALB-photlas-test"
      viewer_protocol_policy     = "redirect-to-https"
      allowed_methods            = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
      cached_methods             = ["GET", "HEAD"]
      compress                   = true
      cache_policy_id            = data.aws_cloudfront_cache_policy.caching_disabled.id
      origin_request_policy_id   = aws_cloudfront_origin_request_policy.alb_test.id
      response_headers_policy_id = data.aws_cloudfront_response_headers_policy.security.id

      function_association {
        event_type   = "viewer-request"
        function_arn = aws_cloudfront_function.frontend_test.arn
      }
    }
  }

  ordered_cache_behavior {
    path_pattern               = "/api/*"
    target_origin_id           = "ALB-photlas-test"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = aws_cloudfront_cache_policy.api_test.id
    origin_request_policy_id   = aws_cloudfront_origin_request_policy.alb_test.id
    response_headers_policy_id = data.aws_cloudfront_response_headers_policy.security.id

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.frontend_test.arn
    }
  }

  ordered_cache_behavior {
    path_pattern               = "/tags/*"
    target_origin_id           = "ALB-photlas-test"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = data.aws_cloudfront_cache_policy.tags.id
    origin_request_policy_id   = aws_cloudfront_origin_request_policy.alb_test.id
    response_headers_policy_id = data.aws_cloudfront_response_headers_policy.security.id

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.frontend_test.arn
    }
  }

  ordered_cache_behavior {
    path_pattern               = "/photo-viewer/*"
    target_origin_id           = "ALB-photlas-test"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = data.aws_cloudfront_cache_policy.caching_optimized.id
    origin_request_policy_id   = aws_cloudfront_origin_request_policy.alb_test.id
    response_headers_policy_id = data.aws_cloudfront_response_headers_policy.security.id

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.frontend_test.arn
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

# 写真を読んでよい相手の印（CORS のヘッダー）を、返すたびに付ける（Spec#182）
resource "aws_cloudfront_function" "cdn_cors_test" {
  name    = "photlas-cdn-cors-test"
  runtime = "cloudfront-js-2.0"
  comment = "Spec#182: CORS headers for photos"
  publish = true
  code = replace(
    file("${path.module}/../../../../scripts/cloudfront-function/cdn-cors.js.template"),
    "__ALLOWED_ORIGINS__",
    join(" ", local.uploads_allowed_origins)
  )

  # 置き換えに失敗したまま配置すると、どの相手も写真を読めなくなる
  lifecycle {
    postcondition {
      condition     = !strcontains(self.code, "__ALLOWED_ORIGINS__")
      error_message = "cdn-cors.js.template の __ALLOWED_ORIGINS__ が置き換わっていません。"
    }
  }
}

# ===== test-cdn ディストリビューション（E2QUQ7UASG8U7W / test-cdn.photlas.jp）=====
# S3 photlas-uploads-test を配信。専用 OAC。RHP 無し。CORS の印は Function が付ける（Spec#182）。
resource "aws_cloudfront_distribution" "cdn_test" {
  enabled         = true
  is_ipv6_enabled = true
  comment         = "Photlas Uploads Test CDN"
  aliases         = ["test-cdn.photlas.jp"]
  price_class     = "PriceClass_200"
  http_version    = "http2"

  origin {
    origin_id                = "S3-photlas-uploads-test"
    domain_name              = "photlas-uploads-test-${data.aws_caller_identity.current.account_id}.s3.${var.region}.amazonaws.com"
    origin_access_control_id = aws_cloudfront_origin_access_control.uploads_test.id
  }

  default_cache_behavior {
    target_origin_id         = "S3-photlas-uploads-test"
    viewer_protocol_policy   = "redirect-to-https"
    allowed_methods          = ["GET", "HEAD"]
    cached_methods           = ["GET", "HEAD"]
    compress                 = true
    cache_policy_id          = data.aws_cloudfront_cache_policy.caching_optimized.id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.cors_s3.id

    function_association {
      event_type   = "viewer-response"
      function_arn = aws_cloudfront_function.cdn_cors_test.arn
    }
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
