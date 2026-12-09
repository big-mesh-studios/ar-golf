package dev.argolf.phonecam

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageFormat
import android.graphics.Matrix
import android.graphics.Rect
import android.graphics.YuvImage
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONObject
import org.webrtc.Camera2Enumerator
import org.webrtc.DataChannel
import org.webrtc.DefaultVideoDecoderFactory
import org.webrtc.DefaultVideoEncoderFactory
import org.webrtc.EglBase
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.MediaStreamTrack
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RendererCommon
import org.webrtc.RtpTransceiver
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.SurfaceTextureHelper
import org.webrtc.SurfaceViewRenderer
import org.webrtc.VideoCapturer
import org.webrtc.VideoFrame
import org.webrtc.VideoSink
import org.webrtc.VideoSource
import org.webrtc.VideoTrack
import java.io.ByteArrayOutputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

enum class PhoneCamMode {
  WEBRTC,
  JPEG,
}

data class PhoneCamState(
  val running: Boolean = false,
  val status: String = "Idle",
  val url: String? = null,
  val helper: String? = null,
  val jpegUrl: String? = null,
  val mode: PhoneCamMode? = null,
)

/**
 * Minimal phone-side WebRTC camera.
 *
 * The PC is always the offerer. The phone runs a tiny HTTP signalling server,
 * attaches the camera track to the offered video transceiver, and answers with
 * non-trickle ICE. Media then flows directly between the two devices.
 *
 * Deliberately foreground-only for the spike: no foreground service yet.
 */
class PhoneCamController(private val context: Context) {
  companion object {
    private const val TAG = "PhoneCam"
    private const val PORT = 8765
    private const val JPEG_PORT = 8766
    private const val VIDEO_WIDTH = 640
    private const val VIDEO_HEIGHT = 480
    private const val VIDEO_FPS = 30
    private const val JPEG_FPS = 12
    private const val JPEG_QUALITY = 65
    private const val JPEG_INTERVAL_MS = 1000L / JPEG_FPS
    private const val SOCKET_READ_TIMEOUT_MS = 5000

    @Volatile private var webrtcInitialized = false
  }

  private val _state = MutableStateFlow(PhoneCamState())
  val state: StateFlow<PhoneCamState> = _state.asStateFlow()

  private val lock = Any()

  private var eglBase: EglBase? = null
  private var factory: PeerConnectionFactory? = null
  private var renderer: SurfaceViewRenderer? = null
  private var capturer: VideoCapturer? = null
  private var surfaceTextureHelper: SurfaceTextureHelper? = null
  private var videoSource: VideoSource? = null
  @Volatile private var videoTrack: VideoTrack? = null
  private var peerConnection: PeerConnection? = null
  private var server: SignalServer? = null
  private var jpegServer: JpegStreamServer? = null
  private var jpegSink: VideoSink? = null
  private val jpegExecutor = Executors.newSingleThreadExecutor()
  private val jpegEncoding = AtomicBoolean(false)
  private var lastJpegAt = 0L
  private var wakeLock: PowerManager.WakeLock? = null

  @Volatile private var started = false
  @Volatile private var activeMode: PhoneCamMode? = null
  private var released = false
  private var frontCamera = true

  @Volatile private var iceGatheringLatch: CountDownLatch? = null

  fun previewView(context: Context): SurfaceViewRenderer {
    renderer?.let { return it }

    val egl = eglBase ?: EglBase.create().also { eglBase = it }
    val view = SurfaceViewRenderer(context).apply {
      init(egl.eglBaseContext, null)
      setMirror(frontCamera)
      setEnableHardwareScaler(true)
      setScalingType(RendererCommon.ScalingType.SCALE_ASPECT_FILL)
    }
    renderer = view
    videoTrack?.addSink(view)
    return view
  }

  fun start(mode: PhoneCamMode) {
    if (started) return
    activeMode = mode

    update(
      running = true,
      status = if (mode == PhoneCamMode.WEBRTC) {
        "Starting WebRTC camera…"
      } else {
        "Starting JPEG fallback…"
      },
      mode = mode,
    )

    try {
      acquireWakeLock()
      synchronized(lock) {
        ensureFactory()
        startCamera(mode)
        started = true
      }

      val newServer = SignalServer(PORT) { offer -> handleOffer(offer) }
      newServer.start(SOCKET_READ_TIMEOUT_MS, false)
      server = newServer
      if (mode == PhoneCamMode.JPEG) startJpegServer()

      val address = NetworkAddress.bestIpv4()
      val url = address?.let { "http://$it:$PORT" }
      val jpegUrl = if (mode == PhoneCamMode.JPEG && jpegServer != null) {
        address?.let { "ws://$it:$JPEG_PORT/camera" }
      } else {
        null
      }
      update(
        running = true,
        status = when {
          url == null -> "No Wi-Fi address found"
          mode == PhoneCamMode.WEBRTC -> "Waiting for the PC (WebRTC)"
          else -> "Waiting for the PC (JPEG fallback)"
        },
        url = url,
        helper = when {
          url == null -> "Connect the phone to Wi-Fi or a hotspot"
          mode == PhoneCamMode.WEBRTC -> "In the game: Camera → Connect WebRTC"
          else -> "In the game: Camera → JPEG fallback"
        },
        jpegUrl = jpegUrl,
        mode = mode,
      )
    } catch (error: Throwable) {
      Log.e(TAG, "start failed", error)
      stop()
      update(
        running = false,
        status = "Could not start: ${error.message ?: error.javaClass.simpleName}",
        url = null,
        helper = null,
        mode = null,
      )
    }
  }

  fun stop() {
    val wasActive =
      started || server != null || jpegServer != null || peerConnection != null
    activeMode = null
    if (!wasActive) {
      releaseWakeLock()
      update(
        running = false,
        status = "Idle",
        url = null,
        helper = null,
        jpegUrl = null,
        mode = null,
      )
      return
    }

    synchronized(lock) {
      started = false
      closePeerConnectionLocked()
      stopCamera()
    }
    stopServer()
    stopJpegServer()
    releaseWakeLock()
    update(
      running = false,
      status = "Stopped",
      url = null,
      helper = null,
      jpegUrl = null,
      mode = null,
    )
  }

  fun flipCamera() {
    frontCamera = !frontCamera
    renderer?.setMirror(frontCamera)
    if (!started) return

    try {
      synchronized(lock) {
        if (started) replaceCamera()
      }
    } catch (error: Throwable) {
      Log.e(TAG, "flip failed", error)
      update(status = "Camera flip failed: ${error.message}")
    }
  }

  fun refreshAddress() {
    val address = NetworkAddress.bestIpv4()
    val url = address?.let { "http://$it:$PORT" }
    val mode = activeMode
    val jpegUrl = if (mode == PhoneCamMode.JPEG && jpegServer != null) {
      address?.let { "ws://$it:$JPEG_PORT/camera" }
    } else {
      null
    }
    update(
      url = url,
      helper = when {
        url == null -> "No Wi-Fi address found"
        mode == PhoneCamMode.WEBRTC -> "In the game: Camera → Connect WebRTC"
        mode == PhoneCamMode.JPEG -> "In the game: Camera → JPEG fallback"
        else -> "Start WebRTC or JPEG fallback"
      },
      jpegUrl = jpegUrl,
      mode = mode,
    )
  }

  fun setPermissionDenied() {
    update(
      running = false,
      status = "Camera permission denied",
      url = null,
      helper = "Grant the camera permission, then tap Start",
    )
  }

  fun dispose() {
    if (released) return
    released = true
    stop()
    jpegExecutor.shutdownNow()
    renderer?.release()
    renderer = null
    factory?.dispose()
    factory = null
    eglBase?.release()
    eglBase = null
  }

  /**
   * Handles one non-trickle SDP offer and returns the answer. Called from the
   * NanoHTTPD worker thread, so the peer-connection lifecycle is serialized
   * with [stop] and [flipCamera].
   */
  fun handleOffer(offerSdp: String): JSONObject = synchronized(lock) {
    if (!started) throw IllegalStateException("Camera is not running")
    if (activeMode != PhoneCamMode.WEBRTC) {
      throw IllegalStateException(
        "Phone app is in JPEG fallback mode; use the JPEG fallback button.",
      )
    }
    val track = videoTrack ?: throw IllegalStateException("Camera track is not ready")
    val pcFactory = factory ?: throw IllegalStateException("WebRTC is not ready")

    closePeerConnectionLocked()
    update(status = "PC connected; negotiating…")

    val pc = pcFactory.createPeerConnection(rtcConfiguration(), observer())
      ?: throw IllegalStateException("Could not create PeerConnection")
    peerConnection = pc

    val remoteSet = CountDownLatch(1)
    var remoteError: String? = null
    pc.setRemoteDescription(
      object : SdpObserverAdapter() {
        override fun onSetSuccess() {
          remoteSet.countDown()
        }

        override fun onSetFailure(error: String?) {
          remoteError = error
          remoteSet.countDown()
        }
      },
      SessionDescription(SessionDescription.Type.OFFER, offerSdp),
    )
    if (!remoteSet.await(5, TimeUnit.SECONDS)) {
      throw IllegalStateException("Timed out setting the remote offer")
    }
    remoteError?.let { throw IllegalStateException("Remote offer failed: $it") }

    val videoTransceiver = pc.transceivers.firstOrNull {
      it.mediaType == MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO
    }
    if (videoTransceiver != null) {
      videoTransceiver.setDirection(RtpTransceiver.RtpTransceiverDirection.SEND_ONLY)
      if (!videoTransceiver.sender.setTrack(track, false)) {
        throw IllegalStateException("Could not attach the camera track")
      }
    } else {
      // The PC normally offers a video transceiver. This is a fallback.
      pc.addTrack(track, listOf("phone-camera"))
    }

    val answerLatch = CountDownLatch(1)
    var answer: SessionDescription? = null
    var answerError: String? = null
    pc.createAnswer(
      object : SdpObserverAdapter() {
        override fun onCreateSuccess(description: SessionDescription?) {
          answer = description
          answerLatch.countDown()
        }

        override fun onCreateFailure(error: String?) {
          answerError = error
          answerLatch.countDown()
        }
      },
      MediaConstraints(),
    )
    if (!answerLatch.await(5, TimeUnit.SECONDS)) {
      throw IllegalStateException("Timed out creating the answer")
    }
    answerError?.let { throw IllegalStateException("Creating the answer failed: $it") }
    val localAnswer = answer ?: throw IllegalStateException("Empty answer")

    val gathering = CountDownLatch(1)
    iceGatheringLatch = gathering

    val localSet = CountDownLatch(1)
    var localError: String? = null
    pc.setLocalDescription(
      object : SdpObserverAdapter() {
        override fun onSetSuccess() {
          localSet.countDown()
        }

        override fun onSetFailure(error: String?) {
          localError = error
          localSet.countDown()
        }
      },
      localAnswer,
    )
    if (!localSet.await(5, TimeUnit.SECONDS)) {
      throw IllegalStateException("Timed out setting the local answer")
    }
    localError?.let { throw IllegalStateException("Local answer failed: $it") }

    // Non-trickle ICE: the answer must already contain the host candidates.
    if (!gathering.await(4, TimeUnit.SECONDS)) {
      Log.w(TAG, "ICE gathering did not complete in time")
    }
    iceGatheringLatch = null

    val localDescription = pc.localDescription
      ?: throw IllegalStateException("No local description after gathering")

    update(status = "Answer sent; waiting for media")
    JSONObject()
      .put("type", "answer")
      .put("sdp", localDescription.description)
  }

  private fun ensureFactory() {
    if (factory != null) return

    val egl = eglBase ?: EglBase.create().also { eglBase = it }
    if (!webrtcInitialized) {
      PeerConnectionFactory.initialize(
        PeerConnectionFactory.InitializationOptions.builder(context)
          .setEnableInternalTracer(false)
          .createInitializationOptions(),
      )
      webrtcInitialized = true
    }

    factory = PeerConnectionFactory.builder()
      .setOptions(PeerConnectionFactory.Options())
      .setVideoEncoderFactory(
        DefaultVideoEncoderFactory(egl.eglBaseContext, true, true),
      )
      .setVideoDecoderFactory(DefaultVideoDecoderFactory(egl.eglBaseContext))
      .createPeerConnectionFactory()
  }

  private fun startCamera(mode: PhoneCamMode) {
    val egl = eglBase ?: EglBase.create().also { eglBase = it }
    val pcFactory = factory ?: throw IllegalStateException("No PeerConnectionFactory")
    val enumerator = Camera2Enumerator(context)
    val deviceName = chooseCamera(enumerator)
    val opened = enumerator.createCapturer(deviceName, null)
      ?: throw IllegalStateException("Could not open camera $deviceName")

    var helper: SurfaceTextureHelper? = null
    var source: VideoSource? = null
    var track: VideoTrack? = null
    try {
      val createdHelper = SurfaceTextureHelper.create(
        "PhoneCamCapture",
        egl.eglBaseContext,
      )
      helper = createdHelper
      val createdSource = pcFactory.createVideoSource(opened.isScreencast)
      source = createdSource
      opened.initialize(createdHelper, context, createdSource.capturerObserver)
      val createdTrack = pcFactory.createVideoTrack("phone-camera", createdSource)
      track = createdTrack
      renderer?.let { createdTrack.addSink(it) }
      if (mode == PhoneCamMode.JPEG) {
        val sink = object : VideoSink {
          override fun onFrame(frame: VideoFrame) {
            maybeEncodeJpeg(frame)
          }
        }
        createdTrack.addSink(sink)
        jpegSink = sink
      }
      opened.startCapture(VIDEO_WIDTH, VIDEO_HEIGHT, VIDEO_FPS)

      capturer = opened
      surfaceTextureHelper = createdHelper
      videoSource = createdSource
      videoTrack = createdTrack
      Log.i(TAG, "camera started: $deviceName")
    } catch (error: Throwable) {
      jpegSink = null
      try {
        opened.stopCapture()
      } catch (_: Throwable) {
      }
      opened.dispose()
      helper?.dispose()
      source?.dispose()
      track?.dispose()
      throw error
    }
  }

  private fun replaceCamera() {
    val source = videoSource ?: return
    val helper = surfaceTextureHelper ?: return

    try {
      capturer?.stopCapture()
    } catch (_: Throwable) {
    }
    capturer?.dispose()
    capturer = null

    val enumerator = Camera2Enumerator(context)
    val deviceName = chooseCamera(enumerator)
    val newCapturer = enumerator.createCapturer(deviceName, null)
      ?: throw IllegalStateException("Could not open camera $deviceName")
    newCapturer.initialize(helper, context, source.capturerObserver)
    newCapturer.startCapture(VIDEO_WIDTH, VIDEO_HEIGHT, VIDEO_FPS)
    capturer = newCapturer
    renderer?.setMirror(frontCamera)
    Log.i(TAG, "camera switched: $deviceName")
  }

  private fun chooseCamera(enumerator: Camera2Enumerator): String {
    val names = enumerator.deviceNames
    val desired = names.firstOrNull { name ->
      if (frontCamera) enumerator.isFrontFacing(name) else enumerator.isBackFacing(name)
    }
    return desired
      ?: names.firstOrNull()
      ?: throw IllegalStateException("No camera available")
  }

  private fun stopCamera() {
    try {
      capturer?.stopCapture()
    } catch (_: Throwable) {
    }
    capturer?.dispose()
    capturer = null

    videoTrack?.let { track ->
      jpegSink?.let { track.removeSink(it) }
      renderer?.let { track.removeSink(it) }
    }
    jpegSink = null
    videoTrack?.dispose()
    videoTrack = null
    videoSource?.dispose()
    videoSource = null
    surfaceTextureHelper?.dispose()
    surfaceTextureHelper = null
  }

  private fun rtcConfiguration(): PeerConnection.RTCConfiguration =
    PeerConnection.RTCConfiguration(mutableListOf<PeerConnection.IceServer>()).apply {
      sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
      bundlePolicy = PeerConnection.BundlePolicy.MAXBUNDLE
      rtcpMuxPolicy = PeerConnection.RtcpMuxPolicy.REQUIRE
      continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_ONCE
    }

  private fun observer(): PeerConnection.Observer =
    object : PeerConnection.Observer {
      override fun onSignalingChange(state: PeerConnection.SignalingState) {
        Log.d(TAG, "signalling: $state")
      }

      override fun onIceConnectionChange(state: PeerConnection.IceConnectionState) {
        Log.d(TAG, "ice: $state")
        if (!started) return
        when (state) {
          PeerConnection.IceConnectionState.CONNECTED,
          PeerConnection.IceConnectionState.COMPLETED -> update(status = "PC connected")

          PeerConnection.IceConnectionState.DISCONNECTED,
          PeerConnection.IceConnectionState.CLOSED -> update(status = "PC disconnected")

          PeerConnection.IceConnectionState.FAILED -> update(status = "PC connection failed")

          else -> Unit
        }
      }

      override fun onIceConnectionReceivingChange(receiving: Boolean) {
        Log.d(TAG, "ice receiving: $receiving")
      }

      override fun onIceGatheringChange(state: PeerConnection.IceGatheringState) {
        if (state == PeerConnection.IceGatheringState.COMPLETE) {
          iceGatheringLatch?.countDown()
        }
      }

      override fun onIceCandidate(candidate: IceCandidate) {
        Log.d(TAG, "candidate: ${candidate.sdp}")
      }

      override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>) {
        Log.d(TAG, "candidates removed: ${candidates.size}")
      }

      override fun onAddStream(stream: MediaStream) {
        Log.d(TAG, "add stream")
      }

      override fun onRemoveStream(stream: MediaStream) {
        Log.d(TAG, "remove stream")
      }

      override fun onDataChannel(channel: DataChannel) {
        Log.d(TAG, "data channel")
      }

      override fun onRenegotiationNeeded() {
        Log.d(TAG, "renegotiation needed")
      }
    }

  private fun closePeerConnectionLocked() {
    iceGatheringLatch = null
    peerConnection?.close()
    peerConnection?.dispose()
    peerConnection = null
  }

  private fun stopServer() {
    server?.stop()
    server = null
  }

  private fun startJpegServer() {
    try {
      val jpeg = JpegStreamServer(JPEG_PORT) { count ->
        if (started && activeMode == PhoneCamMode.JPEG) {
          if (count > 0) {
            update(status = "PC connected via JPEG fallback")
          } else {
            update(status = "Waiting for the PC (JPEG fallback)")
          }
        }
      }
      jpeg.start()
      jpegServer = jpeg
      Log.i(TAG, "JPEG fallback listening on :$JPEG_PORT")
    } catch (error: Throwable) {
      Log.e(TAG, "JPEG fallback server failed to start", error)
      jpegServer = null
    }
  }

  private fun stopJpegServer() {
    val jpeg = jpegServer
    jpegServer = null
    if (jpeg != null) {
      try {
        jpeg.stop(1000)
      } catch (_: Throwable) {
      }
    }
  }

  private fun maybeEncodeJpeg(frame: VideoFrame) {
    val jpeg = jpegServer
    if (jpeg == null || !jpeg.hasClients) {
      // The VideoSink caller owns the incoming reference; do not release it.
      return
    }

    val now = SystemClock.elapsedRealtime()
    if (
      now - lastJpegAt < JPEG_INTERVAL_MS ||
      !jpegEncoding.compareAndSet(false, true)
    ) {
      return
    }
    lastJpegAt = now

    frame.retain()
    try {
      jpegExecutor.execute {
        try {
          val bytes = encodeJpeg(frame)
          if (bytes != null) jpeg.broadcastJpeg(bytes)
        } catch (error: Throwable) {
          Log.e(TAG, "JPEG encode failed", error)
        } finally {
          frame.release()
          jpegEncoding.set(false)
        }
      }
    } catch (error: Throwable) {
      frame.release()
      jpegEncoding.set(false)
      Log.e(TAG, "JPEG executor rejected a frame", error)
    }
  }

  private fun encodeJpeg(frame: VideoFrame): ByteArray? {
    val i420 = frame.buffer.toI420() ?: return null
    try {
      val width = i420.width
      val height = i420.height
      val nv21 = i420ToNv21(i420, width, height)
      val yuv = YuvImage(nv21, ImageFormat.NV21, width, height, null)
      val out = ByteArrayOutputStream()
      if (!yuv.compressToJpeg(Rect(0, 0, width, height), JPEG_QUALITY, out)) {
        return null
      }

      val jpeg = out.toByteArray()
      val rotation = frame.rotation
      if (rotation == 0) return jpeg

      val bitmap = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size) ?: return jpeg
      val matrix = Matrix().apply { postRotate(rotation.toFloat()) }
      val rotated = Bitmap.createBitmap(
        bitmap,
        0,
        0,
        bitmap.width,
        bitmap.height,
        matrix,
        true,
      )
      val rotatedOut = ByteArrayOutputStream()
      rotated.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, rotatedOut)
      bitmap.recycle()
      if (rotated !== bitmap) rotated.recycle()
      return rotatedOut.toByteArray()
    } finally {
      i420.release()
    }
  }

  private fun i420ToNv21(
    buffer: VideoFrame.I420Buffer,
    width: Int,
    height: Int,
  ): ByteArray {
    val ySize = width * height
    val chromaSize = (width / 2) * (height / 2)
    val nv21 = ByteArray(ySize + chromaSize * 2)

    val y = buffer.dataY
    var offset = 0
    for (row in 0 until height) {
      y.position(row * buffer.strideY)
      y.get(nv21, offset, width)
      offset += width
    }

    val u = buffer.dataU
    val v = buffer.dataV
    offset = ySize
    for (row in 0 until height / 2) {
      for (col in 0 until width / 2) {
        nv21[offset++] = v.get(row * buffer.strideV + col)
        nv21[offset++] = u.get(row * buffer.strideU + col)
      }
    }
    return nv21
  }

  @SuppressLint("WakelockTimeout")
  private fun acquireWakeLock() {
    if (wakeLock?.isHeld == true) return
    val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
    wakeLock = power
      .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "PhoneCam:stream")
      .apply {
        setReferenceCounted(false)
        acquire()
      }
  }

  private fun releaseWakeLock() {
    wakeLock?.let { held ->
      if (held.isHeld) held.release()
    }
    wakeLock = null
  }

  private fun update(
    running: Boolean = _state.value.running,
    status: String = _state.value.status,
    url: String? = _state.value.url,
    helper: String? = _state.value.helper,
    jpegUrl: String? = _state.value.jpegUrl,
    mode: PhoneCamMode? = _state.value.mode,
  ) {
    _state.value = PhoneCamState(running, status, url, helper, jpegUrl, mode)
  }

  private open class SdpObserverAdapter : SdpObserver {
    override fun onCreateSuccess(description: SessionDescription?) = Unit
    override fun onSetSuccess() = Unit
    override fun onCreateFailure(error: String?) = Unit
    override fun onSetFailure(error: String?) = Unit
  }
}
