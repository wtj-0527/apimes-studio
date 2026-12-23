// CI release builds substitute telemetry credentials; contributor builds use null and console-mirror only.
// No runtime env fallback: shell exports must not enable telemetry transmission.
// `var` so Vitest, which has no build define, can read them as globalThis properties.
declare var APIMES_STUDIO_BUILD_IDENTITY: 'stable' | 'rc' | null
declare var APIMES_STUDIO_POSTHOG_WRITE_KEY: string | null

// CI supplies the diagnostics token endpoint; null disables upload in contributor builds.
// APIMES_STUDIO_DIAGNOSTICS_TOKEN_URL overrides it for developers testing packaged builds against staging.
declare const APIMES_STUDIO_DIAGNOSTICS_TOKEN_URL: string | null

// Full commit the build was made from (`git rev-parse HEAD`); official skill installs pin to it.
declare const APIMES_STUDIO_BUILD_COMMIT: string

// Download folder of a same-version re-release (`0.0.3-respin.<run>.<attempt>`); null in every other build.
declare const APIMES_STUDIO_RUNTIME_FOLDER: string | null
