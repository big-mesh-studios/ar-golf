package dev.argolf.phonecam

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import dev.argolf.phonecam.ui.PhoneCamScreen
import dev.argolf.phonecam.ui.PhoneCamTheme

class MainActivity : ComponentActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    enableEdgeToEdge()
    setContent {
      PhoneCamTheme {
        PhoneCamScreen()
      }
    }
  }
}
