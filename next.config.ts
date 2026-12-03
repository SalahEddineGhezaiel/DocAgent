import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  // Local embeddings: transformers.js loads a native ONNX runtime, which must not be bundled.
  serverExternalPackages: ["@huggingface/transformers", "onnxruntime-node"],
  // onnxruntime-node ships binaries for every platform (288 MB); Vercel runs linux/x64 (45 MB). Leaving the
  // others out keeps the functions under Vercel's 250 MB limit.
  // The native binding is loaded dynamically, so tracing misses it: include the linux/x64 one for the API routes.
  outputFileTracingIncludes: {
    "/api/**": ["node_modules/onnxruntime-node/bin/napi-v*/linux/x64/**"],
  },
  outputFileTracingExcludes: {
    "*": [
      "node_modules/onnxruntime-node/bin/napi-v*/darwin/**",
      "node_modules/onnxruntime-node/bin/napi-v*/win32/**",
      "node_modules/onnxruntime-node/bin/napi-v*/linux/arm64/**",
    ],
  },
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
