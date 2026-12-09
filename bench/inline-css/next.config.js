/** @type {import('next').NextConfig} */
module.exports = {
  distDir: process.env.BENCH_DIST_DIR || '.next',
  experimental: {
    inlineCss: process.env.BENCH_INLINE_CSS !== '0',
  },
}
