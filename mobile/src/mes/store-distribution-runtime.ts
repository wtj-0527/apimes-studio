import { Platform } from 'react-native'
import { setStoreDistribution, storeDistributionFor } from './store-distribution'

// EXPO_PUBLIC_* is inlined at bundle time: a Google Play build sets EXPO_PUBLIC_APIMES_STUDIO_PLAY_BUILD=1.
setStoreDistribution(
  storeDistributionFor(Platform.OS, process.env.EXPO_PUBLIC_APIMES_STUDIO_PLAY_BUILD)
)
