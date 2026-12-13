// APIMes fork layer: imported first by src/main/index.ts so the patches are in place before any
// module registers an IPC handler or builds a menu (apimes-main-brand.ts).
import { installApimesMainBrand } from './apimes-main-brand'

installApimesMainBrand()
