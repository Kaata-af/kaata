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

    AsyncFunction("canOpenHesabPay") { promise: Promise ->
      // Each decision needs a fresh Play account check. Never reuse a result
      // or start a second billing connection while one is already pending.
      if (destroyed || active != null) {
        promise.resolve(false)
        return@AsyncFunction
      }
      val check = CountryCheck(promise)
      active = check
      check.start()
    }.runOnQueue(Queues.MAIN)

    OnDestroy {
      destroyed = true
      main.post { active?.finish(false) }
    }
  }

  // Play delivers the setup, disconnect and config callbacks on the main
  // thread. Keep the timeout and teardown on that same queue.
  private inner class CountryCheck(private val promise: Promise) : BillingClientStateListener {
    private var client: BillingClient? = null
    private val deadline = SystemClock.elapsedRealtime() + TIMEOUT_MS
    private val timeout = Runnable { finish(false) }

    fun start() {
      if (!main.postDelayed(timeout, TIMEOUT_MS)) return finish(false)
      try {
        val context = appContext.reactContext?.applicationContext ?: return finish(false)
        val connection = BillingClient.newBuilder(context)
          .setListener { _, _ -> }
          .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
          .build()
        client = connection
        connection.startConnection(this)
      } catch (_: Exception) {
        finish(false)
      }
    }

    override fun onBillingSetupFinished(result: BillingResult) {
      if (active !== this || destroyed || result.responseCode != BillingClient.BillingResponseCode.OK) {
        return finish(false)
      }
      try {
        val connection = client ?: return finish(false)
        connection.getBillingConfigAsync(GetBillingConfigParams.newBuilder().build()) { status, config ->
          if (active !== this) return@getBillingConfigAsync
          val eligible = try {
            status.responseCode == BillingClient.BillingResponseCode.OK &&
              connection.isReady && config?.countryCode == "AF"
          } catch (_: Exception) {
            false
          }
          finish(eligible)
        }
      } catch (_: Exception) {
        finish(false)
      }
    }

    override fun onBillingServiceDisconnected() = finish(false)

    fun finish(eligible: Boolean) {
      if (active !== this) return
      active = null
      main.removeCallbacks(timeout)
      try {
        client?.endConnection()
      } catch (_: Exception) {
        return promise.resolve(false)
      } finally {
        client = null
      }
      promise.resolve(eligible && !destroyed && SystemClock.elapsedRealtime() < deadline)
    }
  }

  private companion object {
    const val TIMEOUT_MS = 4_000L
  }
}
