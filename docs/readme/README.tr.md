<h1 align="center">
  <a href="https://www.apimes.com/"><img src="../../resources/build/icon.png" alt="APIMes" width="64" valign="middle" /></a> APIMes
</h1>

<p align="center">
  <img src="https://img.shields.io/badge/license-MIT-08C?style=flat" alt="Lisans: MIT" />
  <a href="https://x.com/apimesunion"><img src="https://img.shields.io/badge/X-000000?logo=x&logoColor=white" alt="APIMes Studio'yı X'te takip edin" /></a>
  <img src="https://img.shields.io/badge/macOS%20%7C%20Windows%20%7C%20Linux-4493F8?style=flat-square" alt="Desteklenen platformlar: macOS, Windows ve Linux" />
</p>

<p align="center">
  <sub><a href="../../README.md">English</a> · <a href="README.zh-CN.md">中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a> · <a href="README.es.md">Español</a> · <a href="README.fr.md">Français</a> · <a href="README.pt.md">Português</a> · <a href="README.ru.md">Русский</a></sub>
</p>

<p align="center">
  <strong>100x geliştiriciler için yapay zekâ orkestratörü.</strong><br/>
  Codex, Claude Code, OpenCode veya Pi'yi yan yana çalıştırın - her biri kendi worktree'sinde, hepsi tek yerden takip edilir.
</p>

<h3 align="center"><a href="https://www.apimes.com/#download"><ins>APIMes'yı indirin</ins></a></h3>

## Özellikler

### Mobil Yardımcı

Ajanlarınızı telefonunuzdan izleyin ve yönlendirin - bir ajan işini bitirdiğinde bildirim alın, nerede olursanız olun takip talimatı gönderin.

[iOS · Android](https://www.apimes.com/#mobile)

### Paralel Worktree'ler

Tek bir prompt'u beş ajana birden dağıtın; her biri kendi izole git worktree'sinde çalışsın - sonuçları karşılaştırıp kazananı merge edin.

[Dokümanlar →](../site/content/docs/model/worktrees.mdx)

### Terminal Bölmeleri

WebGL ile çizilen Ghostty ayarında terminaller, sınırsız bölme ve yeniden başlatmadan sağ çıkan scrollback.

[Dokümanlar →](../site/content/docs/terminal.mdx)

### Tasarım Modu

Gerçek bir Chromium penceresindeki herhangi bir arayüz öğesine tıklayın; öğenin HTML'i, CSS'i ve kırpılmış ekran görüntüsü doğrudan ajanınızın prompt'una gitsin.

[Dokümanlar →](../site/content/docs/browser/design-mode.mdx)

### GitHub ve Linear, Yerleşik

PR'ları, issue'ları ve proje panolarını uygulamanın içinde gezin - herhangi bir görevden worktree açın, bağlam değiştirmeden inceleyin.

[Dokümanlar →](../site/content/docs/review/linear.mdx)

### SSH Worktree'leri

Ajanları güçlü bir uzak makinede çalıştırın; dosya düzenleme, git ve terminaller eksiksiz - otomatik yeniden bağlanma ve port yönlendirme dahil.

[Dokümanlar →](../site/content/docs/ssh.mdx)

### Yapay Zekâ Diff'lerine Not Düşün

Herhangi bir diff satırına yorum bırakın ve ajana geri gönderin - APIMes Studio'dan çıkmadan inceleyin, düzenleyin ve commit edin.

[Dokümanlar →](../site/content/docs/review/annotate-ai-diff.mdx)

### Dosyaları Ajanlara Sürükleyin

Her yerde otomatik kaydeden VS Code editörü - dosyaları veya görselleri doğrudan bir ajan prompt'una sürükleyin.

[Dokümanlar →](../site/content/docs/editing/file-explorer.mdx)

### APIMes Studio CLI

APIMes Studio'yı ajanlar da kullanır - her akışı `apimes worktree create`, `snapshot`, `click` ve `fill` ile script'leyin.

[Dokümanlar →](../site/content/docs/cli/overview.mdx)

**Kutudan çıkan diğerleri:**

- **[Hızlı açma](../site/content/docs/model/quick-open.mdx)** - Worktree'ler, dosyalar, ajanlar, komutlar ve repo bağlamı arasında akışınızdan çıkmadan arama yapın.
- **[Hesap değiştirme ve kullanım takibi](../site/content/docs/agents/usage-tracking.mdx)** - Claude ve Codex kullanımınızı ve limit sıfırlanma zamanlarını görün, yeniden giriş yapmadan hesaplar arasında geçiş yapın.
- **[Zengin repo önizlemeleri](../site/content/docs/editing/markdown.mdx)** - Çalışma alanında Markdown, görsel, PDF ve repo dokümanlarını önizleyin.
- **[Bilgisayar Kullanımı](../site/content/docs/cli/computer-use.mdx)** - Bir akış gerçek etkileşim gerektirdiğinde ajanların masaüstü uygulamalarını ve görünür arayüzü kullanmasına izin verin.
- **[Bildirimler ve okunmadı durumu](../site/content/docs/notifications.mdx)** - Bir ajan bittiğinde ya da ilginizi istediğinde haberiniz olsun; sonra dönmek için konuşmaları okunmadı olarak işaretleyin.
- **Ve çok daha fazlası** - her gün sürüm çıkarıyoruz, bu liste sürekli geride kalıyor. Asıl özellik listesi [changelog](https://www.apimes.com/studio/changelog).

---

## Desteklenen Ajanlar

**Herhangi bir CLI ajanıyla** çalışır - terminalde çalışan her şey APIMes Studio'da da çalışır.

<p>
  <a href="https://docs.anthropic.com/claude/docs/claude-code"><kbd><img src="../assets/claude-logo.svg" alt="Claude Code logosu" width="16" valign="middle" /> Claude Code</kbd></a> &nbsp;
  <a href="https://github.com/openai/codex"><kbd><img src="https://www.google.com/s2/favicons?domain=openai.com&sz=64" alt="Codex logosu" width="16" valign="middle" /> Codex</kbd></a> &nbsp;
  <a href="https://x.ai/cli"><kbd><img src="https://www.google.com/s2/favicons?domain=x.ai&sz=64" alt="Grok logosu" width="16" valign="middle" /> Grok</kbd></a> &nbsp;
  <a href="https://cursor.com/cli"><kbd><img src="https://www.google.com/s2/favicons?domain=cursor.com&sz=64" alt="Cursor logosu" width="16" valign="middle" /> Cursor</kbd></a> &nbsp;
  <a href="https://docs.github.com/en/copilot/how-tos/set-up/install-copilot-cli"><kbd><img src="https://www.google.com/s2/favicons?domain=github.com&sz=64" alt="GitHub Copilot logosu" width="16" valign="middle" /> GitHub Copilot</kbd></a> &nbsp;
  <a href="https://dev.meta.ai/docs/muse-code"><kbd><img src="../../src/shared/agent-icons/muse.png" alt="Muse logosu" width="16" valign="middle" /> Muse</kbd></a> &nbsp;
  <a href="https://deepseek-harness.github.io/deepseek-harness/"><kbd><img src="../../src/shared/agent-icons/dsh.png" alt="DeepSeek Harness logosu" width="16" valign="middle" /> DeepSeek Harness</kbd></a> &nbsp;
  <a href="https://zcode.z.ai/en/docs"><kbd><img src="../../src/shared/agent-icons/zcode.png" alt="ZCode logosu" width="16" valign="middle" /> ZCode</kbd></a> &nbsp;
  <a href="https://opencode.ai/docs/cli/"><kbd><img src="https://www.google.com/s2/favicons?domain=opencode.ai&sz=64" alt="OpenCode logosu" width="16" valign="middle" /> OpenCode</kbd></a> &nbsp;
  <a href="https://mimo.xiaomi.com/coder"><kbd><img src="https://www.google.com/s2/favicons?domain=mimo.xiaomi.com&sz=64" alt="MiMo Code logosu" width="16" valign="middle" /> MiMo Code</kbd></a> &nbsp;
  <a href="https://ampcode.com/manual#install"><kbd><img src="https://www.google.com/s2/favicons?domain=ampcode.com&sz=64" alt="Amp logosu" width="16" valign="middle" /> Amp</kbd></a> &nbsp;
  <a href="https://openclaude.gitlawb.com/"><kbd><img src="../../resources/openclaude-logo.png" alt="OpenClaude logosu" width="16" valign="middle" /> OpenClaude</kbd></a> &nbsp;
  <a href="https://antigravity.google/docs/getting-started?tab=cli"><kbd><img src="https://www.google.com/s2/favicons?domain=antigravity.google&sz=64" alt="Antigravity logosu" width="16" valign="middle" /> Antigravity</kbd></a> &nbsp;
  <a href="https://pi.dev"><kbd><img src="https://pi.dev/favicon.svg" alt="Pi logosu" width="16" valign="middle" /> Pi</kbd></a> &nbsp;
  <a href="https://omp.sh"><kbd><img src="https://omp.sh/favicon.svg" alt="oh-my-pi logosu" width="16" valign="middle" /> oh-my-pi</kbd></a> &nbsp;
  <a href="https://hermes-agent.nousresearch.com/docs/"><kbd><img src="https://www.google.com/s2/favicons?domain=nousresearch.com&sz=64" alt="Hermes Agent logosu" width="16" valign="middle" /> Hermes Agent</kbd></a> &nbsp;
  <a href="https://devin.ai/cli"><kbd><img src="https://www.google.com/s2/favicons?domain=devin.ai&sz=64" alt="Devin logosu" width="16" valign="middle" /> Devin</kbd></a> &nbsp;
  <a href="https://goose-docs.ai/docs/quickstart/"><kbd><img src="https://www.google.com/s2/favicons?domain=goose-docs.ai&sz=64" alt="Goose logosu" width="16" valign="middle" /> Goose</kbd></a> &nbsp;
  <a href="https://docs.augmentcode.com/cli/overview"><kbd><img src="https://www.google.com/s2/favicons?domain=augmentcode.com&sz=64" alt="Auggie logosu" width="16" valign="middle" /> Auggie</kbd></a> &nbsp;
  <a href="https://github.com/autohandai/code-cli"><kbd><img src="https://www.google.com/s2/favicons?domain=autohand.ai&sz=64" alt="Autohand Code logosu" width="16" valign="middle" /> Autohand Code</kbd></a> &nbsp;
  <a href="https://github.com/charmbracelet/crush"><kbd><img src="https://www.google.com/s2/favicons?domain=charm.sh&sz=64" alt="Charm logosu" width="16" valign="middle" /> Charm</kbd></a> &nbsp;
  <a href="https://docs.cline.bot/cline-cli/overview"><kbd><img src="https://www.google.com/s2/favicons?domain=cline.bot&sz=64" alt="Cline logosu" width="16" valign="middle" /> Cline</kbd></a> &nbsp;
  <a href="https://www.codebuddy.ai/cli"><kbd><img src="https://www.google.com/s2/favicons?domain=codebuddy.ai&sz=64" alt="CodeBuddy logosu" width="16" valign="middle" /> CodeBuddy</kbd></a> &nbsp;
  <a href="https://www.codebuff.com/docs/help/quick-start"><kbd><img src="https://www.google.com/s2/favicons?domain=codebuff.com&sz=64" alt="Codebuff logosu" width="16" valign="middle" /> Codebuff</kbd></a> &nbsp;
  <a href="https://freebuff.com"><kbd><img src="../../src/shared/agent-icons/freebuff.png" alt="Freebuff logosu" width="16" valign="middle" /> Freebuff</kbd></a> &nbsp;
  <a href="https://commandcode.ai/docs/quickstart"><kbd><img src="https://www.google.com/s2/favicons?domain=commandcode.ai&sz=64" alt="Command Code logosu" width="16" valign="middle" /> Command Code</kbd></a> &nbsp;
  <a href="https://docs.continue.dev/cli/quickstart"><kbd><img src="https://www.google.com/s2/favicons?domain=continue.dev&sz=64" alt="Continue logosu" width="16" valign="middle" /> Continue</kbd></a> &nbsp;
  <a href="https://docs.factory.ai/cli/getting-started/quickstart"><kbd><img src="../assets/droid-logo.svg" alt="Droid logosu" width="16" valign="middle" /> Droid</kbd></a> &nbsp;
  <a href="https://kilo.ai/docs/cli"><kbd><img src="https://raw.githubusercontent.com/Kilo-Org/kilocode/main/packages/kilo-vscode/assets/icons/kilo-light.svg" alt="Kilocode logosu" width="16" valign="middle" /> Kilocode</kbd></a> &nbsp;
  <a href="https://www.kimi.com/code/docs/en/kimi-code-cli/getting-started.html"><kbd><img src="https://www.google.com/s2/favicons?domain=moonshot.cn&sz=64" alt="Kimi logosu" width="16" valign="middle" /> Kimi</kbd></a> &nbsp;
  <a href="https://kiro.dev/docs/cli/"><kbd><img src="https://www.google.com/s2/favicons?domain=kiro.dev&sz=64" alt="Kiro logosu" width="16" valign="middle" /> Kiro</kbd></a> &nbsp;
  <a href="https://github.com/mistralai/mistral-vibe"><kbd><img src="https://www.google.com/s2/favicons?domain=mistral.ai&sz=64" alt="Mistral Vibe logosu" width="16" valign="middle" /> Mistral Vibe</kbd></a> &nbsp;
  <a href="https://github.com/QwenLM/qwen-code"><kbd><img src="https://www.google.com/s2/favicons?domain=qwenlm.github.io&sz=64" alt="Qwen Code logosu" width="16" valign="middle" /> Qwen Code</kbd></a> &nbsp;
  <a href="https://support.atlassian.com/rovo/docs/install-and-run-rovo-dev-cli-on-your-device/"><kbd><img src="https://www.google.com/s2/favicons?domain=atlassian.com&sz=64" alt="Rovo Dev logosu" width="16" valign="middle" /> Rovo Dev</kbd></a> &nbsp;
  <kbd>+ her CLI ajanı</kbd>
</p>

---

## Kurulum

- [Masaüstü - macOS, Windows, Linux](https://www.apimes.com/#download)
- [Mobil Yardımcı - iOS, Android](https://www.apimes.com/#mobile)

---

## Topluluk ve Destek

- **Twitter / X:** Güncellemeler ve duyurular için **[@apimesunion](https://x.com/apimesunion)** hesabını takip edin.

- **Geri bildirim ve fikirler:** Hızlı sürüm çıkarıyoruz. Eksik bulduğunuz bir şey mi var? [Yeni bir özellik isteyin](https://www.apimes.com/tickets?new=1&category=studio).
- [gizlilik ve telemetri dokümanlarında](https://www.apimes.com/legal/privacy)

---

## Geliştirme

Katkıda bulunmak veya yerelde çalıştırmak ister misiniz? [CONTRIBUTING.md](../../.github/CONTRIBUTING.md) rehberimize bakın.

Mobil uygulamayı bir masaüstü sunucusuyla eşleştiren relay de bu repoda,
[`cloud/`](../../cloud/README.md) altında yer alıyor; ayrı bir pnpm workspace'i ve kurulum rehberi var.

## Lisans

APIMes Studio, [MIT Lisansı](../../LICENSE) altında ücretsiz ve açık kaynaktır.
