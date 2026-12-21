// APIMes fork layer: APIMes connects phones through the APIMes relay, else the same Wi‑Fi.
// Tailscale keeps working for whoever sets it up, but the app never suggests it (王总 12-10).
// Upstream copy that recommends Tailscale is swapped here, by i18n key, at display time, so the
// locale catalogs and components stay identical to upstream. Strings that only label an address
// the user already chose (a "Tailscale · 100.x" row) are left alone. Plugin version copy is swapped
// the same way (PLUGIN_NEEDS_UPDATE). Overrides drop the upstream string's interpolation values.

import { isApimesForkActive } from './apimes-fork-mode'

export const APIMES_COPY_OVERRIDE_LOCALES = [
  'en',
  'zh',
  'zh-Hant',
  'ja',
  'ko',
  'es',
  'fr',
  'pt',
  'ru',
  'tr',
  'de'
] as const

type OverrideLocale = (typeof APIMES_COPY_OVERRIDE_LOCALES)[number]
type LocalizedCopy = Record<OverrideLocale, string>

const PAIR_ON_WIFI: LocalizedCopy = {
  en: 'Retry, or use LAN to pair on the same Wi‑Fi.',
  zh: '请重试，或改用局域网在同一 Wi‑Fi 下配对',
  'zh-Hant': '請重試，或改用區域網路在同一 Wi‑Fi 下配對',
  ja: '再試行するか、同じ Wi‑Fi で LAN ペアリングを使用してください。',
  ko: '다시 시도하거나 같은 Wi‑Fi에서 LAN으로 페어링하세요.',
  es: 'Reintenta o usa LAN para emparejar en la misma red Wi‑Fi.',
  fr: 'Réessayez, ou utilisez le réseau local pour associer sur le même Wi‑Fi.',
  pt: 'Tente novamente ou use a LAN para parear na mesma rede Wi‑Fi.',
  ru: 'Повторите попытку или выполните сопряжение по локальной сети в той же сети Wi‑Fi.',
  tr: 'Yeniden deneyin veya aynı Wi‑Fi üzerinde LAN ile eşleştirin.',
  de: 'Versuche es erneut oder kopple per LAN im selben WLAN.'
}

const NEARBY_ADDRESS_HINT: LocalizedCopy = {
  en: 'Optional. Pick the Wi‑Fi address your phone should use when it is on the same network — usually faster than Relay. Relay still works when you’re away.',
  zh: '可选。选择手机在同一 Wi‑Fi 下使用的地址，通常比 Relay 更快，外出时仍走 Relay',
  'zh-Hant': '選填。選擇手機在同一 Wi‑Fi 下使用的位址，通常比 Relay 更快，外出時仍走 Relay',
  ja: '任意。同じネットワークにいるときにスマートフォンが使う Wi‑Fi アドレスを選びます。通常は Relay より高速で、外出中は引き続き Relay を使います。',
  ko: '선택 사항. 같은 네트워크에 있을 때 휴대폰이 사용할 Wi‑Fi 주소를 고르세요. 보통 Relay보다 빠르며, 외출 중에는 Relay가 계속 동작합니다.',
  es: 'Opcional. Elige la dirección Wi‑Fi que usará el teléfono cuando esté en la misma red; suele ser más rápida que Relay. Relay sigue funcionando cuando estás fuera.',
  fr: 'Facultatif. Choisissez l’adresse Wi‑Fi que le téléphone utilise sur le même réseau — généralement plus rapide que Relay. Relay fonctionne toujours quand vous êtes ailleurs.',
  pt: 'Opcional. Escolha o endereço Wi‑Fi que o telefone deve usar na mesma rede — geralmente mais rápido que o Relay. O Relay continua funcionando quando você está fora.',
  ru: 'Необязательно. Выберите адрес Wi‑Fi, который телефон будет использовать в той же сети, — обычно это быстрее Relay. Вне дома Relay продолжит работать.',
  tr: 'İsteğe bağlı. Telefonun aynı ağdayken kullanacağı Wi‑Fi adresini seçin; genellikle Relay’den hızlıdır. Uzaktayken Relay çalışmaya devam eder.',
  de: 'Optional. Wähle die WLAN-Adresse, die das Telefon im selben Netzwerk nutzt – meist schneller als Relay. Unterwegs funktioniert Relay weiterhin.'
}

// Plugins gate on the Orca code Studio carries (plugin-host-version.ts), whose version Studio never
// shows: a plugin that needs newer code needs a newer APIMes, whatever version it names.
const PLUGIN_NEEDS_UPDATE: LocalizedCopy = {
  en: 'Needs an APIMes update',
  zh: '需要更新 APIMes',
  'zh-Hant': '需要更新 APIMes',
  ja: 'APIMes のアップデートが必要です',
  ko: 'APIMes 업데이트가 필요합니다',
  es: 'Requiere actualizar APIMes',
  fr: 'Nécessite une mise à jour d’APIMes',
  pt: 'Requer atualizar o APIMes',
  ru: 'Нужно обновить APIMes',
  tr: 'APIMes güncellemesi gerekiyor',
  de: 'Erfordert ein APIMes-Update'
}

const PLUGIN_NEEDS_NEWER_APP: LocalizedCopy = {
  en: 'This plugin needs a newer version of APIMes.',
  zh: '此插件需要更新版本的 APIMes',
  'zh-Hant': '此外掛需要更新版本的 APIMes',
  ja: 'このプラグインには新しいバージョンの APIMes が必要です。',
  ko: '이 플러그인에는 최신 버전의 APIMes가 필요합니다.',
  es: 'Este plugin necesita una versión más reciente de APIMes.',
  fr: 'Ce plugin nécessite une version plus récente d’APIMes.',
  pt: 'Este plugin precisa de uma versão mais recente do APIMes.',
  ru: 'Этому плагину нужна более новая версия APIMes.',
  tr: 'Bu eklenti APIMes’in daha yeni bir sürümünü gerektiriyor.',
  de: 'Dieses Plugin braucht eine neuere Version von APIMes.'
}

/** Upstream i18n key → APIMes copy per UI locale. */
export const APIMES_COPY_OVERRIDES: Readonly<Record<string, LocalizedCopy>> = {
  'auto.components.settings.PluginDetailPage.needsOrcaTitle': PLUGIN_NEEDS_UPDATE,
  'auto.components.settings.PluginDetailPage.needsOrcaBody': PLUGIN_NEEDS_NEWER_APP,
  'auto.components.settings.PluginManagerRows.needsOrca': PLUGIN_NEEDS_UPDATE,
  'auto.components.settings.PluginUpdateAllDialog.needsOrca': PLUGIN_NEEDS_UPDATE,
  'auto.components.settings.pluginError.incompatible': PLUGIN_NEEDS_NEWER_APP,
  'auto.components.settings.MobilePairingConnectionOptions.localDescription': {
    en: 'Phone must be on the same Wi‑Fi as this computer. No account needed.',
    zh: '手机必须和这台电脑连接同一 Wi‑Fi，无需账号',
    'zh-Hant': '手機必須和這台電腦連接同一 Wi‑Fi，無需帳號',
    ja: 'スマートフォンはこのコンピューターと同じ Wi‑Fi に接続している必要があります。アカウントは不要です。',
    ko: '휴대폰이 이 컴퓨터와 같은 Wi‑Fi에 연결되어 있어야 합니다. 계정은 필요 없습니다.',
    es: 'El teléfono debe estar en la misma red Wi‑Fi que este equipo. No se necesita cuenta.',
    fr: 'Le téléphone doit être sur le même Wi‑Fi que cet ordinateur. Aucun compte requis.',
    pt: 'O telefone precisa estar na mesma rede Wi‑Fi que este computador. Não é preciso conta.',
    ru: 'Телефон должен быть в той же сети Wi‑Fi, что и этот компьютер. Аккаунт не нужен.',
    tr: 'Telefon bu bilgisayarla aynı Wi‑Fi ağında olmalıdır. Hesap gerekmez.',
    de: 'Das Telefon muss im selben WLAN wie dieser Computer sein. Kein Konto nötig.'
  },
  'auto.components.settings.MobilePairingSetupSection.step2LocalDescription': {
    en: 'The phone must be on the same Wi‑Fi to reach this address.',
    zh: '手机必须连接同一 Wi‑Fi 才能访问此地址',
    'zh-Hant': '手機必須連接同一 Wi‑Fi 才能存取此位址',
    ja: 'このアドレスに接続するには、スマートフォンが同じ Wi‑Fi に接続している必要があります。',
    ko: '이 주소에 접속하려면 휴대폰이 같은 Wi‑Fi에 연결되어 있어야 합니다.',
    es: 'El teléfono debe estar en la misma red Wi‑Fi para llegar a esta dirección.',
    fr: 'Le téléphone doit être sur le même Wi‑Fi pour joindre cette adresse.',
    pt: 'O telefone precisa estar na mesma rede Wi‑Fi para acessar este endereço.',
    ru: 'Чтобы открыть этот адрес, телефон должен быть в той же сети Wi‑Fi.',
    tr: 'Bu adrese ulaşmak için telefon aynı Wi‑Fi ağında olmalıdır.',
    de: 'Das Telefon muss im selben WLAN sein, um diese Adresse zu erreichen.'
  },
  'auto.components.settings.MobilePairingSetupSection.step2RelayDescription': NEARBY_ADDRESS_HINT,
  'auto.components.mobile.MobileHero.directAddressHint': NEARBY_ADDRESS_HINT,
  'auto.components.mobile.CustomNetworkAddressDialog.description': {
    en: 'Advertise an address your phone can reach — for example an IP address, hostname, or reverse-proxy URL.',
    zh: '公布一个手机可访问的地址，例如 IP 地址、主机名或反向代理 URL',
    'zh-Hant': '公布一個手機可存取的位址，例如 IP 位址、主機名稱或反向代理 URL',
    ja: 'スマートフォンが接続できるアドレスを公開します（IP アドレス、ホスト名、リバースプロキシ URL など）。',
    ko: '휴대폰이 접속할 수 있는 주소를 알립니다. 예: IP 주소, 호스트 이름, 리버스 프록시 URL.',
    es: 'Anuncia una dirección a la que llegue el teléfono, por ejemplo una IP, un nombre de host o una URL de proxy inverso.',
    fr: 'Annoncez une adresse joignable par le téléphone — par exemple une adresse IP, un nom d’hôte ou une URL de proxy inverse.',
    pt: 'Anuncie um endereço que o telefone alcance — por exemplo, um IP, nome de host ou URL de proxy reverso.',
    ru: 'Укажите адрес, доступный телефону, — например IP-адрес, имя хоста или URL обратного прокси.',
    tr: 'Telefonun erişebileceği bir adres bildirin; örneğin bir IP adresi, ana bilgisayar adı veya ters proxy URL’si.',
    de: 'Gib eine Adresse an, die das Telefon erreicht – etwa eine IP-Adresse, einen Hostnamen oder eine Reverse-Proxy-URL.'
  },
  'auto.components.mobile.MobileRelayMintFailureNotice.unavailableBody': {
    en: 'Use LAN to pair on the same Wi‑Fi.',
    zh: '可改用局域网，在同一 Wi‑Fi 下配对',
    'zh-Hant': '可改用區域網路，在同一 Wi‑Fi 下配對',
    ja: '同じ Wi‑Fi で LAN ペアリングを使用してください。',
    ko: '같은 Wi‑Fi에서 LAN으로 페어링하세요.',
    es: 'Usa LAN para emparejar en la misma red Wi‑Fi.',
    fr: 'Utilisez le réseau local pour associer sur le même Wi‑Fi.',
    pt: 'Use a LAN para parear na mesma rede Wi‑Fi.',
    ru: 'Выполните сопряжение по локальной сети в той же сети Wi‑Fi.',
    tr: 'Aynı Wi‑Fi üzerinde LAN ile eşleştirin.',
    de: 'Kopple per LAN im selben WLAN.'
  },
  'auto.components.mobile.MobileRelayMintFailureNotice.body': PAIR_ON_WIFI,
  'auto.components.mobile.MobileRelayMintFailureNotice.reconnectBody': {
    en: 'Sign in to APIMes again to use APIMes Relay, or use LAN to pair on the same Wi‑Fi.',
    zh: '请重新登录 APIMes 以使用 APIMes Relay，或改用局域网在同一 Wi‑Fi 下配对',
    'zh-Hant': '請重新登入 APIMes 以使用 APIMes Relay，或改用區域網路在同一 Wi‑Fi 下配對',
    ja: 'APIMes Relay を使うには APIMes に再ログインするか、同じ Wi‑Fi で LAN ペアリングを使用してください。',
    ko: 'APIMes Relay를 사용하려면 APIMes에 다시 로그인하거나, 같은 Wi‑Fi에서 LAN으로 페어링하세요.',
    es: 'Vuelve a iniciar sesión en APIMes para usar APIMes Relay, o usa LAN para emparejar en la misma red Wi‑Fi.',
    fr: 'Reconnectez-vous à APIMes pour utiliser APIMes Relay, ou utilisez le réseau local pour associer sur le même Wi‑Fi.',
    pt: 'Entre novamente no APIMes para usar o APIMes Relay ou use a LAN para parear na mesma rede Wi‑Fi.',
    ru: 'Войдите в APIMes снова, чтобы пользоваться APIMes Relay, или выполните сопряжение по локальной сети в той же сети Wi‑Fi.',
    tr: 'APIMes Relay’i kullanmak için APIMes’e yeniden giriş yapın veya aynı Wi‑Fi üzerinde LAN ile eşleştirin.',
    de: 'Melde dich erneut bei APIMes an, um APIMes Relay zu nutzen, oder kopple per LAN im selben WLAN.'
  },
  'auto.components.mobile.MobileRelayMintFailureNotice.rateLimitedBody': {
    en: 'APIMes Relay is busy. Wait a minute and retry, or use LAN to pair on the same Wi‑Fi.',
    zh: 'APIMes Relay 正忙，请等一分钟再重试，或改用局域网在同一 Wi‑Fi 下配对',
    'zh-Hant': 'APIMes Relay 忙碌中，請等一分鐘再重試，或改用區域網路在同一 Wi‑Fi 下配對',
    ja: 'APIMes Relay は混雑しています。1 分ほど待って再試行するか、同じ Wi‑Fi で LAN ペアリングを使用してください。',
    ko: 'APIMes Relay가 사용 중입니다. 1분 후 다시 시도하거나 같은 Wi‑Fi에서 LAN으로 페어링하세요.',
    es: 'APIMes Relay está ocupado. Espera un minuto y reintenta, o usa LAN para emparejar en la misma red Wi‑Fi.',
    fr: 'APIMes Relay est occupé. Attendez une minute et réessayez, ou utilisez le réseau local pour associer sur le même Wi‑Fi.',
    pt: 'O APIMes Relay está ocupado. Aguarde um minuto e tente novamente, ou use a LAN para parear na mesma rede Wi‑Fi.',
    ru: 'APIMes Relay занят. Подождите минуту и повторите попытку или выполните сопряжение по локальной сети в той же сети Wi‑Fi.',
    tr: 'APIMes Relay meşgul. Bir dakika bekleyip yeniden deneyin veya aynı Wi‑Fi üzerinde LAN ile eşleştirin.',
    de: 'APIMes Relay ist ausgelastet. Warte eine Minute und versuche es erneut, oder kopple per LAN im selben WLAN.'
  },
  'auto.components.settings.RuntimePairingUrlGenerator.custom-description': {
    en: 'Advertise an address another device can reach — a LAN host or a full ws(s):// URL.',
    zh: '公布其他设备可访问的地址：局域网主机，或完整 ws(s):// URL',
    'zh-Hant': '公布其他裝置可存取的位址：區域網路主機，或完整 ws(s):// URL',
    ja: '他のデバイスが接続できるアドレス（LAN ホストまたは完全な ws(s):// URL）を公開します。',
    ko: '다른 기기가 접속할 수 있는 주소(LAN 호스트 또는 전체 ws(s):// URL)를 알립니다.',
    es: 'Anuncia una dirección a la que llegue otro dispositivo: un host de la LAN o una URL ws(s):// completa.',
    fr: 'Annoncez une adresse joignable par un autre appareil — un hôte du réseau local ou une URL ws(s):// complète.',
    pt: 'Anuncie um endereço que outro dispositivo alcance — um host da LAN ou uma URL ws(s):// completa.',
    ru: 'Укажите адрес, доступный другому устройству, — хост локальной сети или полный URL ws(s)://.',
    tr: 'Başka bir cihazın erişebileceği bir adres bildirin: bir LAN ana bilgisayarı veya tam bir ws(s):// URL’si.',
    de: 'Gib eine Adresse an, die ein anderes Gerät erreicht – einen LAN-Host oder eine vollständige ws(s)://-URL.'
  },
  'auto.components.settings.RuntimePairingUrlGenerator.anotherDeviceHelp': {
    en: 'LAN or another reachable address',
    zh: '局域网或其他可达地址',
    'zh-Hant': '區域網路或其他可連線的位址',
    ja: 'LAN または他の到達可能なアドレス',
    ko: 'LAN 또는 접속 가능한 다른 주소',
    es: 'LAN u otra dirección accesible',
    fr: 'Réseau local ou autre adresse joignable',
    pt: 'LAN ou outro endereço acessível',
    ru: 'Локальная сеть или другой доступный адрес',
    tr: 'LAN veya erişilebilir başka bir adres',
    de: 'LAN oder eine andere erreichbare Adresse'
  },
  'auto.components.settings.RuntimePairingUrlGenerator.noExternalAddress': {
    en: 'No address for another device was found. Connect this computer to a LAN, refresh, or choose Custom address.',
    zh: '未找到其他设备可访问的地址。请将这台电脑连接到局域网后刷新，或选择“自定义地址”',
    'zh-Hant':
      '找不到其他裝置可存取的位址。請將這台電腦連接到區域網路後重新整理，或選擇「自訂位址」',
    ja: '他のデバイス用のアドレスが見つかりません。このコンピューターを LAN に接続して更新するか、「カスタムアドレス」を選択してください。',
    ko: '다른 기기용 주소를 찾지 못했습니다. 이 컴퓨터를 LAN에 연결한 뒤 새로 고치거나 "사용자 지정 주소"를 선택하세요.',
    es: 'No se encontró ninguna dirección para otro dispositivo. Conecta este equipo a una LAN, actualiza o elige Dirección personalizada.',
    fr: 'Aucune adresse pour un autre appareil n’a été trouvée. Connectez cet ordinateur à un réseau local, actualisez ou choisissez Adresse personnalisée.',
    pt: 'Nenhum endereço para outro dispositivo foi encontrado. Conecte este computador a uma LAN, atualize ou escolha Endereço personalizado.',
    ru: 'Адрес для другого устройства не найден. Подключите этот компьютер к локальной сети, обновите или выберите «Свой адрес».',
    tr: 'Başka bir cihaz için adres bulunamadı. Bu bilgisayarı bir LAN’a bağlayıp yenileyin veya Özel adres’i seçin.',
    de: 'Keine Adresse für ein anderes Gerät gefunden. Verbinde diesen Computer mit einem LAN, aktualisiere oder wähle „Eigene Adresse“.'
  },
  'auto.components.sidebar.AddRemoteHostDialog.loopbackBlocked': {
    en: 'Enable the SSH tunnel override or create a new link using the other host’s LAN address.',
    zh: '启用 SSH 隧道选项，或使用另一台主机的局域网地址创建新链接',
    'zh-Hant': '啟用 SSH 通道選項，或使用另一台主機的區域網路位址建立新連結',
    ja: 'SSH トンネルのオーバーライドを有効にするか、もう一方のホストの LAN アドレスで新しいリンクを作成してください。',
    ko: 'SSH 터널 재정의를 켜거나 다른 호스트의 LAN 주소로 새 링크를 만드세요.',
    es: 'Activa la anulación del túnel SSH o crea un enlace nuevo con la dirección LAN del otro host.',
    fr: 'Activez le contournement par tunnel SSH ou créez un nouveau lien avec l’adresse réseau local de l’autre hôte.',
    pt: 'Ative a substituição por túnel SSH ou crie um novo link com o endereço LAN do outro host.',
    ru: 'Включите обход через SSH-туннель или создайте новую ссылку с адресом другого хоста в локальной сети.',
    tr: 'SSH tüneli geçersiz kılmasını etkinleştirin veya diğer ana bilgisayarın LAN adresiyle yeni bir bağlantı oluşturun.',
    de: 'Aktiviere die SSH-Tunnel-Option oder erstelle einen neuen Link mit der LAN-Adresse des anderen Hosts.'
  },
  'auto.components.settings.RuntimeHostAccessForm.loopbackRecoveryTunnel': {
    en: 'On the other computer, open Share this computer and create a link for Another device with its LAN address. If you reach it through an SSH tunnel, turn on the option below.',
    zh: '在另一台电脑上打开“共享此电脑”，使用其局域网地址为“其他设备”创建链接；如果你通过 SSH 隧道访问，请打开下面的选项',
    'zh-Hant':
      '在另一台電腦上開啟「分享此電腦」，使用其區域網路位址為「其他裝置」建立連結；如果你透過 SSH 通道存取，請開啟下方選項',
    ja: 'もう一方のコンピューターで「このコンピューターを共有」を開き、その LAN アドレスで「別のデバイス」用のリンクを作成してください。SSH トンネル経由で接続する場合は、下のオプションをオンにしてください。',
    ko: '다른 컴퓨터에서 "이 컴퓨터 공유"를 열고 LAN 주소로 "다른 기기"용 링크를 만드세요. SSH 터널로 접속한다면 아래 옵션을 켜세요.',
    es: 'En el otro equipo, abre Compartir este equipo y crea un enlace para Otro dispositivo con su dirección LAN. Si accedes mediante un túnel SSH, activa la opción de abajo.',
    fr: 'Sur l’autre ordinateur, ouvrez Partager cet ordinateur et créez un lien pour Un autre appareil avec son adresse réseau local. Si vous y accédez par un tunnel SSH, activez l’option ci-dessous.',
    pt: 'No outro computador, abra Compartilhar este computador e crie um link para Outro dispositivo com o endereço LAN dele. Se você acessa por um túnel SSH, ative a opção abaixo.',
    ru: 'На другом компьютере откройте «Поделиться этим компьютером» и создайте ссылку для «Другого устройства» с его адресом в локальной сети. Если вы подключаетесь через SSH-туннель, включите параметр ниже.',
    tr: 'Diğer bilgisayarda Bu bilgisayarı paylaş’ı açın ve LAN adresiyle Başka bir cihaz için bağlantı oluşturun. Ona bir SSH tüneli üzerinden ulaşıyorsanız aşağıdaki seçeneği açın.',
    de: 'Öffne auf dem anderen Computer „Diesen Computer teilen“ und erstelle mit seiner LAN-Adresse einen Link für „Anderes Gerät“. Wenn du ihn über einen SSH-Tunnel erreichst, aktiviere die Option unten.'
  }
}

function overrideLocale(language: string | undefined): OverrideLocale {
  return APIMES_COPY_OVERRIDE_LOCALES.find((locale) => locale === language) ?? 'en'
}

/** The APIMes copy for an upstream key, or null when the key keeps upstream's text. */
export function apimesCopyOverride(key: string, language: string | undefined): string | null {
  if (!isApimesForkActive()) {
    return null
  }
  const copy = APIMES_COPY_OVERRIDES[key]
  return copy ? copy[overrideLocale(language)] : null
}

/** i18next post-processor; runs before apimes-brand so the result still gets brand rewrites. */
export const APIMES_COPY_OVERRIDE_POST_PROCESSOR = {
  type: 'postProcessor' as const,
  name: 'apimes-copy-override',
  process: (
    value: unknown,
    key: string | string[],
    _options: unknown,
    translator: { language?: string }
  ): unknown => {
    const lookup = Array.isArray(key) ? key[0] : key
    return typeof lookup === 'string'
      ? (apimesCopyOverride(lookup, translator?.language) ?? value)
      : value
  }
}
