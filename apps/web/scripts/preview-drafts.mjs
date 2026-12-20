// Nitro’s vite preview follows the last build, including a later public build.
process.env.NITRO_HOST = "127.0.0.1";
await import("../.drafts/output/server/index.mjs");
