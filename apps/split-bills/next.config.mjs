/** Static export: each app is plain files that deploy to its own subdomain. */
export default {
  output: "export",
  trailingSlash: true,
  transpilePackages: ["@sera-apps/kit"],
  images: { unoptimized: true },
};
