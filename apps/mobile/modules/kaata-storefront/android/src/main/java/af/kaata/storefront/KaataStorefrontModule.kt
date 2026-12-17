package af.kaata.storefront

import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import com.android.billingclient.api.BillingClient
import com.android.billingclient.api.BillingClientStateListener
import com.android.billingclient.api.BillingResult
import com.android.billingclient.api.GetBillingConfigParams
import com.android.billingclient.api.PendingPurchasesParams
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class KaataStorefrontModule : Module() {
  private val main = Handler(Looper.getMainLooper())
  private var active: CountryCheck? = null
  @Volatile private var destroyed = false

  override fun definition() = ModuleDefinition {
    Name("KaataStorefront")

    AsyncFunction("hesabPayAvailability") { promise: Promise ->
      checkStore { result -> promise.resolve(result) }
    }.runOnQueue(Queues.MAIN)

    // Preserve the old boolean bridge for earlier JS bundles.
    AsyncFunction("canOpenHesabPay") { promise: Promise ->
      checkStore { result -> promise.resolve(result == AVAILABLE) }
    }.runOnQueue(Queues.MAIN)

    OnDestroy {
      destroyed = true
      main.post { active?.finish() }
    }
  }

  // Never reuse a result or start a second billing connection during a check.
  private fun checkStore(resolve: (String) -> Unit) {
    if (destroyed || active != null) return resolve(UNVERIFIED)
    val check = CountryCheck(resolve)
    active = check
    check.start()
  }

  // Play delivers the setup, disconnect and config callbacks on the main
  // thread. Keep the timeout and teardown on that same queue.
  private inner class CountryCheck(private val resolve: (String) -> Unit) : BillingClientStateListener {
    private var client: BillingClient? = null
    private val deadline = SystemClock.elapsedRealtime() + TIMEOUT_MS
    private val timeout = Runnable { finish() }

    fun start() {
      if (!main.postDelayed(timeout, TIMEOUT_MS)) return finish()
      try {
        val context = appContext.reactContext?.applicationContext ?: return finish()
        val connection = BillingClient.newBuilder(context)
          .setListener { _, _ -> }
          .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
          .build()
        client = connection
        connection.startConnection(this)
      } catch (_: Exception) {
        finish()
      }
    }

    override fun onBillingSetupFinished(result: BillingResult) {
      if (active !== this || destroyed || result.responseCode != BillingClient.BillingResponseCode.OK) {
        return finish()
      }
      try {
        val connection = client ?: return finish()
        connection.getBillingConfigAsync(GetBillingConfigParams.newBuilder().build()) { status, config ->
          if (active !== this) return@getBillingConfigAsync
          val availability = try {
            val code = config?.countryCode
            when {
              status.responseCode != BillingClient.BillingResponseCode.OK || !connection.isReady -> UNVERIFIED
              code == null || code.length != 2 || code.any { it !in 'A'..'Z' } -> UNVERIFIED
              code == "AF" -> AVAILABLE
              else -> UNSUPPORTED
            }
          } catch (_: Exception) {
            UNVERIFIED
          }
          finish(availability)
        }
      } catch (_: Exception) {
        finish()
      }
    }

    override fun onBillingServiceDisconnected() = finish()

    fun finish(result: String = UNVERIFIED) {
      if (active !== this) return
      active = null
      main.removeCallbacks(timeout)
      try {
        client?.endConnection()
      } catch (_: Exception) {
        return resolve(UNVERIFIED)
      } finally {
        client = null
      }
      resolve(if (destroyed || SystemClock.elapsedRealtime() >= deadline) UNVERIFIED else result)
    }
  }

  private companion object {
    const val AVAILABLE = "available"
    const val UNSUPPORTED = "unsupported"
    const val UNVERIFIED = "unverified"
    const val TIMEOUT_MS = 4_000L
  }
}
