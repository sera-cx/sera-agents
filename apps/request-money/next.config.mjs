/**
 * Static export. BASE_PATH lets one host serve every app under its own path
 * (agents.sera.cx/store/<app>); leave it unset to serve from a domain root.
 */
export default {
  output: "export",
  trailingSlash: true,
  basePath: process.env.BASE_PATH || undefined,
  transpilePackages: ["@sera-apps/kit"],
  images: { unoptimized: true },
};
