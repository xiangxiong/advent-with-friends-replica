declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    BUCKET?: R2Bucket;
    WAFFO_ENVIRONMENT?: string;
    WAFFO_MERCHANT_ID?: string;
    WAFFO_PRIVATE_KEY?: string;
  }
}
