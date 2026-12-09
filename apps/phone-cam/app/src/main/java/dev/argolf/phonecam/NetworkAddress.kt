package dev.argolf.phonecam

import java.net.Inet4Address
import java.net.NetworkInterface

/** Finds the LAN address the PC should use to reach this phone. */
object NetworkAddress {
  fun bestIpv4(): String? {
    val candidates = mutableListOf<Pair<String, Inet4Address>>()

    try {
      for (network in NetworkInterface.getNetworkInterfaces()) {
        if (!network.isUp || network.isLoopback) continue
        for (address in network.inetAddresses) {
          if (
            address is Inet4Address &&
            address.isSiteLocalAddress &&
            !address.isLoopbackAddress
          ) {
            candidates.add(network.name to address)
          }
        }
      }
    } catch (_: Throwable) {
      return null
    }

    val preferred = candidates.firstOrNull { (name, _) ->
      name.startsWith("wlan") || name.startsWith("ap") || name.startsWith("swlan")
    }
    return (preferred ?: candidates.firstOrNull())?.second?.hostAddress
  }
}
