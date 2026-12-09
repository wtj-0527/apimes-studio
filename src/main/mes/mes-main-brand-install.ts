// Mes fork layer: imported first by src/main/index.ts so the patches are in place before any
// module registers an IPC handler or builds a menu (mes-main-brand.ts).
import { installMesMainBrand } from './mes-main-brand'

installMesMainBrand()
