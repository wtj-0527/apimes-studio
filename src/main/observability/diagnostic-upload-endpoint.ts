export function resolveDiagnosticBuildTokenEndpoint(): string | null {
  const endpoint =
    typeof APIMES_STUDIO_DIAGNOSTICS_TOKEN_URL !== 'undefined'
      ? APIMES_STUDIO_DIAGNOSTICS_TOKEN_URL
      : // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Vitest has no build define; the value is checked right after.
        ((globalThis as { APIMES_STUDIO_DIAGNOSTICS_TOKEN_URL?: string | null })
          .APIMES_STUDIO_DIAGNOSTICS_TOKEN_URL ?? null)
  return typeof endpoint === 'string' && endpoint.length > 0 ? endpoint : null
}

export function resolveDiagnosticBuildIdentity(): 'stable' | 'rc' | null {
  const ident =
    typeof APIMES_STUDIO_BUILD_IDENTITY !== 'undefined'
      ? APIMES_STUDIO_BUILD_IDENTITY
      : // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Vitest has no build define; the value is checked right after.
        ((globalThis as { APIMES_STUDIO_BUILD_IDENTITY?: 'stable' | 'rc' | null })
          .APIMES_STUDIO_BUILD_IDENTITY ?? null)
  return ident === 'stable' || ident === 'rc' ? ident : null
}

export function resolveDiagnosticTokenEndpoint(): string | null {
  const buildEndpoint = resolveDiagnosticBuildTokenEndpoint()
  // Pin official builds to the support endpoint named by the UI, regardless of user environment.
  if (resolveDiagnosticBuildIdentity()) {
    return buildEndpoint
  }
  const fromEnv = process.env.APIMES_STUDIO_DIAGNOSTICS_TOKEN_URL
  if (fromEnv && fromEnv.length > 0) {
    return fromEnv
  }
  return buildEndpoint
}

export function resolveDiagnosticOrcaChannel(): 'stable' | 'rc' | 'dev' {
  const ident = resolveDiagnosticBuildIdentity()
  if (ident === 'stable' || ident === 'rc') {
    return ident
  }
  return 'dev'
}
