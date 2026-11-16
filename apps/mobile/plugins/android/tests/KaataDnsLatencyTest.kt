package af.kaata.app.network

import java.net.InetAddress
import java.net.UnknownHostException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference
import okhttp3.Dns

/** Also run by the Android instrumentation fixture against the exact native source. */
internal fun runDnsLatencyTests(verify: (Boolean, String) -> Unit) {
  val address = listOf(numericAddress("8.8.8.8"))
  val policy = AtomicReference(DnsPolicy(41))
  val systemCalls = AtomicInteger()
  val fallbackCalls = AtomicInteger()
  val cached = RecoveringDns(object : Dns {
    override fun lookup(hostname: String): List<InetAddress> {
      systemCalls.incrementAndGet()
      throw UnknownHostException("injected system failure")
    }
  }, { policy.get() }, FallbackResolver { _, _, _ ->
    fallbackCalls.incrementAndGet()
    DnsAnswer(address, System.nanoTime() + TimeUnit.SECONDS.toNanos(30))
  })
  cached.lookup(API_HOST)
  cached.lookup(API_HOST)
  verify(systemCalls.get() == 1 && fallbackCalls.get() == 1,
    "valid same-network fallback cache bypasses slow system DNS")
  policy.set(DnsPolicy(42))
  cached.lookup(API_HOST)
  verify(fallbackCalls.get() == 2,
    "network change still invalidates cache before primary lookup")
  policy.set(DnsPolicy(42, blockedReason = "KAATA_DNS_PRIVATE_DNS"))
  val beforeBlocked = systemCalls.get()
  try { cached.lookup(API_HOST) } catch (_: UnknownHostException) { /* Expected system failure. */ }
  verify(systemCalls.get() == beforeBlocked + 1 && fallbackCalls.get() == 2,
    "blocked policy uses system DNS without the warm fallback cache")

  val entered = CountDownLatch(1)
  val release = CountDownLatch(1)
  val exited = CountDownLatch(1)
  val stuckCalls = AtomicInteger()
  val recoveries = AtomicInteger()
  val stuckPolicy = AtomicReference(DnsPolicy(43))
  var cacheAnswers = false
  val stuck = RecoveringDns(object : Dns {
    override fun lookup(hostname: String): List<InetAddress> {
      stuckCalls.incrementAndGet()
      entered.countDown()
      // Android's resolver can remain blocked after Future.cancel(true).
      while (release.count > 0) {
        try { release.await() } catch (_: InterruptedException) { /* Deliberately uninterruptible. */ }
      }
      exited.countDown()
      return listOf(numericAddress("1.1.1.1"))
    }
  }, { stuckPolicy.get() }, FallbackResolver { _, _, ipv6Only ->
    recoveries.incrementAndGet()
    val addresses = if (ipv6Only) listOf(numericAddress("2606:4700:4700::1111")) else address
    // Initially zero TTL forces retries while the primary worker is still blocked.
    DnsAnswer(addresses, System.nanoTime() + if (cacheAnswers) TimeUnit.SECONDS.toNanos(30) else 0)
  })
  val callers = Executors.newFixedThreadPool(6)
  try {
    val start = CountDownLatch(1)
    val begun = System.nanoTime()
    val replies = (1..6).map { callers.submit<List<InetAddress>> {
      start.await()
      stuck.lookup(API_HOST)
    } }
    start.countDown()
    verify(entered.await(2, TimeUnit.SECONDS), "cold primary lookup starts")
    verify(replies.all { it.get(3, TimeUnit.SECONDS) == address },
      "cold recovery completes while primary DNS ignores cancellation")
    verify(TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - begun) < 2500,
      "slow primary leaves time within the 20-second sync deadline")
    verify(recoveries.get() == 1, "concurrent cold requests share primary and fallback work")
    repeat(8) { verify(stuck.lookup(API_HOST) == address, "busy primary still permits bounded fallback") }
    verify(stuckCalls.get() == 1, "uninterruptible primary never grows threads or queued work")
    cacheAnswers = true
    stuck.lookup(API_HOST)
    stuckPolicy.set(DnsPolicy(44, ipv6Only = true))
    verify(stuck.lookup(API_HOST).single() is java.net.Inet6Address,
      "network and IP-family change invalidates cache while primary remains stuck")
  } finally {
    release.countDown()
    callers.shutdownNow()
    check(exited.await(2, TimeUnit.SECONDS)) { "synthetic primary worker did not finish" }
  }
  verify(stuck.lookup(API_HOST).single() is java.net.Inet6Address,
    "late primary result cannot replace a newer network fallback cache")

  val blockedSystem = AtomicInteger()
  val normalAddress = listOf(numericAddress("1.1.1.1"))
  val direct = RecoveringDns(object : Dns {
    override fun lookup(hostname: String): List<InetAddress> {
      blockedSystem.incrementAndGet()
      return normalAddress
    }
  }, { DnsPolicy(44, blockedReason = "KAATA_DNS_VPN") }, FallbackResolver { _, _, _ ->
    error("A blocked or unrelated host must never use public recovery")
  })
  verify(direct.lookup(API_HOST) == normalAddress && direct.lookup("example.invalid") == normalAddress,
    "healthy system answers remain usable under VPN and for unrelated hosts")
  verify(blockedSystem.get() == 2, "blocked and unrelated lookups keep direct system behavior")

  val normalCalls = AtomicInteger()
  val needlessFallback = AtomicInteger()
  val normal = RecoveringDns(object : Dns {
    override fun lookup(hostname: String): List<InetAddress> {
      normalCalls.incrementAndGet()
      return normalAddress
    }
  }, { DnsPolicy(45) }, FallbackResolver { _, _, _ ->
    needlessFallback.incrementAndGet()
    throw UnknownHostException("public resolvers unavailable")
  })
  verify((1..2000).all { normal.lookup(API_HOST) == normalAddress } && normalCalls.get() == 2000,
    "healthy sequential system lookups survive worker handoff")
  verify(needlessFallback.get() == 0, "healthy primary never needs public fallback during handoff")

  val primaryEntered = CountDownLatch(1)
  val primaryRelease = CountDownLatch(1)
  val changingPolicy = AtomicReference(DnsPolicy(46))
  val forbiddenFallbacks = AtomicInteger()
  val changing = RecoveringDns(object : Dns {
    override fun lookup(hostname: String): List<InetAddress> {
      primaryEntered.countDown()
      primaryRelease.await(2, TimeUnit.SECONDS)
      throw UnknownHostException("primary failed after policy changed")
    }
  }, { changingPolicy.get() }, FallbackResolver { _, _, _ ->
    forbiddenFallbacks.incrementAndGet()
    DnsAnswer(address, System.nanoTime() + TimeUnit.SECONDS.toNanos(30))
  })
  val caller = Executors.newSingleThreadExecutor()
  try {
    val reply = caller.submit<UnknownHostException> {
      try { changing.lookup(API_HOST); error("Expected policy refusal") }
      catch (failure: UnknownHostException) { failure }
    }
    check(primaryEntered.await(2, TimeUnit.SECONDS))
    changingPolicy.set(DnsPolicy(46, blockedReason = "KAATA_DNS_VPN"))
    primaryRelease.countDown()
    verify(reply.get(3, TimeUnit.SECONDS).message == "KAATA_DNS_VPN" && forbiddenFallbacks.get() == 0,
      "policy change during primary lookup prevents public recovery")
  } finally {
    primaryRelease.countDown()
    caller.shutdownNow()
  }
}
