package expo.modules.apimesappattestation

import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.security.keystore.StrongBoxUnavailableException
import android.util.Base64
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.spec.ECGenParameterSpec
import java.util.UUID

private const val KEYSTORE = "AndroidKeyStore"

// Hardware key attestation: a throwaway EC key generated in the TEE (StrongBox when present) with
// APIMes' challenge; its certificate chain, rooted at Google, names this app's package and signing
// certificate. The key is deleted once the chain is read.
class ApimesAppAttestationModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ApimesAppAttestation")

    Function("isSupported") {
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.N
    }

    // This install's lasting id (src/app-attestation/phone-install-id.ts): ANDROID_ID, which Android
    // scopes to this app's signing key, user and device and keeps across reinstalls, hashed here so
    // the raw value never leaves the app. Null where Android offers none.
    Function("stableInstallId") {
      val context = appContext.reactContext ?: return@Function null
      val androidId = Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID)
      if (androidId.isNullOrBlank()) return@Function null
      val digest = MessageDigest.getInstance("SHA-256")
        .digest("apimes-phone-install:$androidId".toByteArray(Charsets.UTF_8))
      Base64.encodeToString(digest, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    }

    AsyncFunction("attestAndroid") { challenge: String ->
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) {
        throw CodedException("ERR_KEY_ATTESTATION_UNSUPPORTED", "Key attestation needs Android 7", null)
      }
      val strongBox =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.P &&
          (appContext.reactContext?.packageManager?.hasSystemFeature(PackageManager.FEATURE_STRONGBOX_KEYSTORE) ?: false)
      val alias = "apimes-app-attestation-" + UUID.randomUUID()
      try {
        try {
          generate(alias, challenge, strongBox)
        } catch (e: Exception) {
          if (!strongBox || !isStrongBoxFailure(e)) throw e
          generate(alias, challenge, false)
        }
        val store = KeyStore.getInstance(KEYSTORE).apply { load(null) }
        val chain = store.getCertificateChain(alias)
          ?: throw CodedException("ERR_KEY_ATTESTATION", "No attestation chain", null)
        chain.map { Base64.encodeToString(it.encoded, Base64.NO_WRAP) }
      } finally {
        try {
          KeyStore.getInstance(KEYSTORE).apply { load(null) }.deleteEntry(alias)
        } catch (_: Exception) {
        }
      }
    }
  }

  private fun generate(alias: String, challenge: String, strongBox: Boolean) {
    val spec = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
      .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
      .setDigests(KeyProperties.DIGEST_SHA256)
      .setAttestationChallenge(challenge.toByteArray(Charsets.UTF_8))
    if (strongBox && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      spec.setIsStrongBoxBacked(true)
    }
    KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, KEYSTORE).apply {
      initialize(spec.build())
      generateKeyPair()
    }
  }

  // Devices advertising StrongBox can still refuse a key there (often as a ProviderException
  // wrapping StrongBoxUnavailableException); the TEE then attests just as well.
  private fun isStrongBoxFailure(e: Throwable): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return false
    var cause: Throwable? = e
    while (cause != null) {
      if (cause is StrongBoxUnavailableException) return true
      cause = cause.cause
    }
    return e is java.security.ProviderException
  }
}
