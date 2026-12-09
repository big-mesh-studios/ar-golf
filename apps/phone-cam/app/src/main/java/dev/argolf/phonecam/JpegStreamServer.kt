package dev.argolf.phonecam

import android.util.Log
import org.java_websocket.WebSocket
import org.java_websocket.handshake.ClientHandshake
import org.java_websocket.server.WebSocketServer
import java.net.InetSocketAddress

/**
 * Broadcasts JPEG frames to PC fallback clients over a WebSocket.
 *
 * This is the second transport. It lets a PC that cannot complete the WebRTC
 * ICE handshake still receive the phone camera over plain TCP. The frames come
 * from the same WebRTC video track as the primary stream, so the camera is only
 * open once.
 */
class JpegStreamServer(
  port: Int,
  private val onClientCount: (Int) -> Unit = {},
) : WebSocketServer(InetSocketAddress(port)) {
  val hasClients: Boolean
    get() = connections.isNotEmpty()

  fun broadcastJpeg(bytes: ByteArray) {
    if (connections.isNotEmpty()) broadcast(bytes)
  }

  override fun onOpen(connection: WebSocket, handshake: ClientHandshake) {
    Log.i(TAG, "client open: ${connection.remoteSocketAddress}")
    onClientCount(connections.size)
  }

  override fun onClose(
    connection: WebSocket,
    code: Int,
    reason: String,
    remote: Boolean,
  ) {
    Log.i(TAG, "client close: $code $reason remote=$remote")
    onClientCount(connections.size)
  }

  override fun onMessage(connection: WebSocket, message: String) {
    // The PC only receives frames; no client messages are needed.
  }

  override fun onError(connection: WebSocket?, error: Exception) {
    Log.e(TAG, "websocket error", error)
  }

  override fun onStart() {
    Log.i(TAG, "listening on $address")
  }

  companion object {
    private const val TAG = "PhoneCamJpeg"
  }
}
