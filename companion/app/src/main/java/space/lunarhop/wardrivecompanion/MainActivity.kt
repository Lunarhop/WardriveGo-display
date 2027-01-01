package space.lunarhop.wardrivecompanion

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView

class MainActivity : Activity() {
    private lateinit var status: TextView
    private val handler = Handler(Looper.getMainLooper())
    private val ticker = object : Runnable {
        override fun run() {
            status.text = RelayService.statusLine
            handler.postDelayed(this, 1000)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val prefs = getSharedPreferences("companion", Context.MODE_PRIVATE)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(48, 64, 48, 48)
        }
        root.addView(TextView(this).apply { text = "Wardrive Companion"; textSize = 26f })
        root.addView(TextView(this).apply {
            text = "Zero --BLE--> this phone --cell--> relay --> glasses HUD"
            textSize = 15f
        })
        val token = EditText(this).apply {
            hint = "Relay token (from pi5 ~/docker/wardrive-relay/.env)"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            setText(prefs.getString("token", ""))
        }
        root.addView(token)
        val url = EditText(this).apply {
            hint = "Relay status URL"
            setText(prefs.getString("url", "https://wardrive.lunarhop.space/status"))
        }
        root.addView(url)
        status = TextView(this).apply { textSize = 16f; text = RelayService.statusLine }
        val start = Button(this).apply {
            text = "Start relaying"
            setOnClickListener {
                prefs.edit()
                    .putString("token", token.text.toString().trim())
                    .putString("url", url.text.toString().trim())
                    .apply()
                requestPerms()
                val i = Intent(this@MainActivity, RelayService::class.java)
                if (Build.VERSION.SDK_INT >= 26) startForegroundService(i) else startService(i)
            }
        }
        val stop = Button(this).apply {
            text = "Stop"
            setOnClickListener { stopService(Intent(this@MainActivity, RelayService::class.java)) }
        }
        root.addView(start)
        root.addView(stop)
        root.addView(status)
        setContentView(root)
    }

    override fun onResume() { super.onResume(); handler.post(ticker) }
    override fun onPause() { super.onPause(); handler.removeCallbacks(ticker) }

    private fun requestPerms() {
        val want = mutableListOf(
            Manifest.permission.BLUETOOTH_SCAN,
            Manifest.permission.BLUETOOTH_CONNECT,
            Manifest.permission.ACCESS_FINE_LOCATION
        )
        if (Build.VERSION.SDK_INT >= 33) want.add(Manifest.permission.POST_NOTIFICATIONS)
        val missing = want.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (missing.isNotEmpty()) requestPermissions(missing.toTypedArray(), 1)
    }
}
