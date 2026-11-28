import type { NextConfig } from "next"

const nextConfig: NextConfig = {
  // Local-only app: no "X-Powered-By" header.
  poweredByHeader: false,
}

export default nextConfig
