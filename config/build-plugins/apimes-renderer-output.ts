export const rendererOutput = {
  charset: 'ascii',
  chunkFileNames: ({ name }: { name: string }) =>
    /orca/i.test(name) ? 'assets/apimes-[hash].js' : 'assets/[name]-[hash].js',
  assetFileNames: ({ names }: { names: string[] }) =>
    names.some((name) => /orca/i.test(name))
      ? 'assets/apimes-[hash].[ext]'
      : 'assets/[name]-[hash].[ext]'
} as const
