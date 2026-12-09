package dev.argolf.phonecam.ui

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import dev.argolf.phonecam.PhoneCamController
import dev.argolf.phonecam.PhoneCamMode
import dev.argolf.phonecam.PhoneCamState

@Composable
fun PhoneCamScreen() {
  val context = LocalContext.current
  val controller = remember { PhoneCamController(context.applicationContext) }
  val state by controller.state.collectAsState()
  val view = LocalView.current

  DisposableEffect(controller) {
    onDispose { controller.dispose() }
  }

  LaunchedEffect(state.running) {
    view.keepScreenOn = state.running
  }

  var pendingMode by remember { mutableStateOf(PhoneCamMode.WEBRTC) }

  val permissionLauncher = rememberLauncherForActivityResult(
    contract = ActivityResultContracts.RequestPermission(),
  ) { granted ->
    if (granted) controller.start(pendingMode) else controller.setPermissionDenied()
  }

  val onStart: (PhoneCamMode) -> Unit = { mode ->
    pendingMode = mode
    val granted = ContextCompat.checkSelfPermission(
      context,
      Manifest.permission.CAMERA,
    ) == PackageManager.PERMISSION_GRANTED
    if (granted) {
      controller.start(mode)
    } else {
      permissionLauncher.launch(Manifest.permission.CAMERA)
    }
  }

  Row(
    modifier = Modifier
      .fillMaxSize()
      .background(PhoneCamColors.background)
      .systemBarsPadding()
      .padding(16.dp),
    horizontalArrangement = Arrangement.spacedBy(16.dp),
  ) {
    PreviewPane(
      controller = controller,
      state = state,
      modifier = Modifier.weight(1f).fillMaxHeight(),
    )
    ControlsPane(
      context = context,
      controller = controller,
      state = state,
      onStart = onStart,
      modifier = Modifier.widthIn(min = 280.dp, max = 360.dp).fillMaxHeight(),
    )
  }
}

@Composable
private fun PreviewPane(
  controller: PhoneCamController,
  state: PhoneCamState,
  modifier: Modifier,
) {
  val context = LocalContext.current
  val preview = remember { controller.previewView(context) }

  Box(
    modifier = modifier
      .clip(RoundedCornerShape(18.dp))
      .background(Color.Black),
  ) {
    AndroidView(factory = { preview }, modifier = Modifier.fillMaxSize())

    if (!state.running) {
      Box(
        modifier = Modifier.fillMaxSize().background(Color(0xB308121D)),
        contentAlignment = Alignment.Center,
      ) {
        Text(
          "Camera idle",
          color = Color(0xFFB7D8EF),
          style = MaterialTheme.typography.titleMedium,
        )
      }
    }

    Row(
      modifier = Modifier.align(Alignment.TopStart).padding(12.dp),
      verticalAlignment = Alignment.CenterVertically,
    ) {
      Box(
        modifier = Modifier
          .size(10.dp)
          .background(
            if (state.running) Color(0xFF4ADE80) else Color(0xFF64748B),
            RoundedCornerShape(percent = 50),
          ),
      )
      Spacer(Modifier.width(8.dp))
      Text(
        if (state.running) "LIVE" else "OFF",
        color = Color.White,
        fontSize = 12.sp,
        fontFamily = FontFamily.Monospace,
      )
    }

    state.url?.let { url ->
      Text(
        url,
        modifier = Modifier.align(Alignment.BottomStart).padding(12.dp),
        color = PhoneCamColors.accent,
        fontSize = 13.sp,
        fontFamily = FontFamily.Monospace,
      )
    }
  }
}

@Composable
private fun ControlsPane(
  context: Context,
  controller: PhoneCamController,
  state: PhoneCamState,
  onStart: (PhoneCamMode) -> Unit,
  modifier: Modifier,
) {
  Column(
    modifier = modifier.verticalScroll(rememberScrollState()),
    verticalArrangement = Arrangement.spacedBy(12.dp),
  ) {
    Text(
      "AR Golf Phone Cam",
      style = MaterialTheme.typography.headlineSmall,
      color = Color.White,
    )
    Text(
      "WebRTC + JPEG fallback",
      color = PhoneCamColors.accent,
      fontSize = 12.sp,
      fontFamily = FontFamily.Monospace,
    )

    state.mode?.let { mode ->
      Text(
        "Mode: ${if (mode == PhoneCamMode.WEBRTC) "WebRTC" else "JPEG fallback"}",
        color = Color(0xFF93C5FD),
        fontSize = 11.sp,
        fontFamily = FontFamily.Monospace,
      )
    }

    if (state.running) {
      Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Button(
          onClick = controller::stop,
          colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFB91C1C)),
        ) {
          Text("Stop")
        }
        OutlinedButton(onClick = controller::flipCamera) {
          Text("Flip camera")
        }
      }
    } else {
      Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Button(
          onClick = { onStart(PhoneCamMode.WEBRTC) },
          modifier = Modifier.fillMaxWidth(),
        ) {
          Text("Start WebRTC")
        }
        OutlinedButton(
          onClick = { onStart(PhoneCamMode.JPEG) },
          modifier = Modifier.fillMaxWidth(),
        ) {
          Text("Start JPEG fallback")
        }
      }
    }

    Text(
      state.status,
      color = if (state.running) Color(0xFF4ADE80) else Color(0xFFFBBF24),
      fontSize = 13.sp,
    )

    Card(
      colors = CardDefaults.cardColors(containerColor = PhoneCamColors.surface),
    ) {
      val url = state.url
      Column(
        modifier = Modifier.fillMaxWidth().padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
      ) {
        Text("Game address", color = Color(0xFF93C5FD), fontSize = 11.sp)
        Text(
          url ?: "No Wi-Fi address",
          color = Color.White,
          fontFamily = FontFamily.Monospace,
          fontSize = 14.sp,
        )
        state.helper?.let { helper ->
          Text(helper, color = Color(0xFFB7D8EF), fontSize = 11.sp)
        }
        state.jpegUrl?.let { jpeg ->
          Text(
            "JPEG stream: $jpeg",
            color = Color(0xFF93C5FD),
            fontFamily = FontFamily.Monospace,
            fontSize = 11.sp,
          )
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
          TextButton(onClick = controller::refreshAddress) { Text("Refresh IP") }
          if (url != null) {
            TextButton(onClick = { copyUrl(context, url) }) { Text("Copy URL") }
          }
        }
      }
    }

    Text(
      "On the PC game: Camera → use the matching mode above. Both devices must be on the same Wi-Fi.",
      color = Color(0xFF94A3B8),
      fontSize = 11.sp,
    )
    Text(
      "Spike limits: keep the app open and the screen on. No foreground service, pairing token, or auto-reconnect yet.",
      color = Color(0xFF94A3B8),
      fontSize = 11.sp,
    )
  }
}

private fun copyUrl(context: Context, url: String) {
  val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
  clipboard.setPrimaryClip(ClipData.newPlainText("Phone cam URL", url))
}
