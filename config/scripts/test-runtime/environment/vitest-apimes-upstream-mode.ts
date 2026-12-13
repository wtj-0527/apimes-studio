// APIMes: upstream Orca suites assert upstream copy and hosted endpoints; run them with the APIMes
// brand/cloud layers in upstream mode. APIMes suites switch it off (see src/shared/branding).
import { setApimesUpstreamTestMode } from '../../../../src/shared/branding/apimes-fork-mode'

setApimesUpstreamTestMode(true)
