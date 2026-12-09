package dev.argolf.phonecam

import android.util.Log
import fi.iki.elonen.NanoHTTPD
import fi.iki.elonen.NanoHTTPD.IHTTPSession
import fi.iki.elonen.NanoHTTPD.Method
import fi.iki.elonen.NanoHTTPD.Response
import org.json.JSONObject

/**
 * The phone-side signalling endpoint.
 *
 * The PC posts a non-trickle SDP offer to `/offer`; this server hands it to the
 * WebRTC controller and returns the SDP answer. `/health` is a simple liveness
 * probe for the PC page.
 *
 * This is intentionally tiny. It is not the final app's authentication or
 * lifecycle layer; it exists to validate the WebRTC path on real hardware.
 */
class SignalServer(
  port: Int,
  private val onOffer: (String) -> JSONObject,
) : NanoHTTPD(port) {
  override fun serve(session: IHTTPSession): Response {
    if (session.method == Method.OPTIONS) {
      return withCors(
        newFixedLengthResponse(Response.Status.NO_CONTENT, NanoHTTPD.MIME_PLAINTEXT, ""),
      )
    }

    return when {
      session.method == Method.GET && session.uri == "/health" -> {
        withCors(
          newFixedLengthResponse(
            Response.Status.OK,
            "application/json",
            """{"ok":true}""",
          ),
        )
      }

      session.method == Method.POST && session.uri == "/offer" -> {
        handleOffer(session)
      }

      else -> {
        withCors(
          newFixedLengthResponse(
            Response.Status.NOT_FOUND,
            NanoHTTPD.MIME_PLAINTEXT,
            "not found",
          ),
        )
      }
    }
  }

  private fun handleOffer(session: IHTTPSession): Response {
    return try {
      val body = readBody(session)
      val request = JSONObject(body)
      if (request.optString("type") != "offer") {
        return withCors(
          newFixedLengthResponse(
            Response.Status.BAD_REQUEST,
            "application/json",
            """{"error":"expected an offer"}""",
          ),
        )
      }

      val answer = onOffer(request.getString("sdp"))
      withCors(
        newFixedLengthResponse(
          Response.Status.OK,
          "application/json",
          answer.toString(),
        ),
      )
    } catch (error: Throwable) {
      Log.e("PhoneCamSignal", "offer failed", error)
      val message = JSONObject()
        .put("error", error.message ?: "offer failed")
        .toString()
      withCors(
        newFixedLengthResponse(
          Response.Status.INTERNAL_ERROR,
          "application/json",
          message,
        ),
      )
    }
  }

  private fun readBody(session: IHTTPSession): String {
    val length = session.headers["content-length"]?.toIntOrNull() ?: 0
    if (length <= 0) return ""

    val input = session.inputStream
    val bytes = ByteArray(length)
    var offset = 0
    while (offset < length) {
      val read = input.read(bytes, offset, length - offset)
      if (read < 0) break
      offset += read
    }
    return String(bytes, 0, offset, Charsets.UTF_8)
  }

  private fun withCors(response: Response): Response {
    response.addHeader("Access-Control-Allow-Origin", "*")
    response.addHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
    response.addHeader("Access-Control-Allow-Headers", "content-type")
    response.addHeader("Cache-Control", "no-store")
    return response
  }
}
