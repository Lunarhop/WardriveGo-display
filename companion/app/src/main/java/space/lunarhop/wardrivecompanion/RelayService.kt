package space.lunarhop.wardrivecompanion

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.ParcelUuid
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.SystemClock
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import java.util.concurrent.Executors

@SuppressLint("MissingPermission")
class RelayService : Service() {
    companion object {
        val SERVICE_UUID: UUID = UUID.fromString("7f3a0001-8c2e-4b6a-9d1f-2e5a6b7c8d90")
        val STATUS_UUID: UUID = UUID.fromString("7f3a0002-8c2e-4b6a-9d1f-2e5a6b7c8d90")
        val CCCD: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")
        @Volatile var statusLine: String = "stopped"
    }

    private val handler = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor()
    private var gatt: BluetoothGatt? = null
    private var scanning = false
    @Volatile private var running = false
    private val ignoredAddresses = mutableSetOf<String>()
    @Volatile private var lastFix: Location? = null
    @Volatile private var lastFixAtMs: Long = 0
    private val locationListener = LocationListener { loc ->
        lastFix = loc; lastFixAtMs = SystemClock.elapsedRealtime()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        running = true
        startForeground(1, notification("searching for Zero…"))
        try {
            val lm = getSystemService(LocationManager::class.java)
            lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000, 0f, locationListener)
        } catch (_: Exception) {}
        startScan()
        return START_STICKY
    }

    override fun onDestroy() {
        running = false
        try { getSystemService(LocationManager::class.java).removeUpdates(locationListener) } catch (_: Exception) {}
        stopScan()
        gatt?.close(); gatt = null
        statusLine = "stopped"
        super.onDestroy()
    }

    private fun notification(text: String): Notification {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel("relay", "Wardrive relay", NotificationManager.IMPORTANCE_LOW)
        )
        return Notification.Builder(this, "relay")
            .setContentTitle("Wardrive Companion")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
            .build()
    }

    private fun setStatus(s: String) {
        statusLine = s
        getSystemService(NotificationManager::class.java).notify(1, notification(s))
    }

    private fun adapter(): BluetoothAdapter? =
        (getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager).adapter

    private val scanCallback = object : ScanCallback() {
        override fun onScanResult(callbackType: Int, result: ScanResult) {
            // Zero advertises only the WardriveESP bridge UUID (two 128-bit
            // UUIDs overflow the advertisement); match by name, then find
            // the status service during GATT discovery.
            val name = result.scanRecord?.deviceName ?: result.device.name ?: return
            if (!name.startsWith("WardriveESP-")) return
            if (result.device.address in ignoredAddresses) return
            stopScan()
            setStatus("found ${result.device.name ?: result.device.address}, connecting…")
            gatt = result.device.connectGatt(this@RelayService, false, gattCallback)
        }
        override fun onScanFailed(errorCode: Int) {
            setStatus("BLE scan failed ($errorCode), retrying…")
            handler.postDelayed({ if (running) startScan() }, 5000)
        }
    }

    private fun startScan() {
        val scanner = adapter()?.bluetoothLeScanner ?: run {
            setStatus("Bluetooth off or unavailable"); return
        }
        if (scanning) return
        scanning = true
        setStatus("searching for Zero (wardrive status service)…")
        val settings = ScanSettings.Builder()
            .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build()
        scanner.startScan(null, settings, scanCallback)
    }

    private fun stopScan() {
        if (!scanning) return
        scanning = false
        try { adapter()?.bluetoothLeScanner?.stopScan(scanCallback) } catch (_: Exception) {}
    }

    private val gattCallback = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) {
            if (newState == BluetoothProfile.STATE_CONNECTED) {
                setStatus("connected, discovering services…")
                g.requestMtu(512)
            } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                setStatus("Zero disconnected, searching again…")
                g.close(); if (gatt === g) gatt = null
                handler.postDelayed({ if (running) startScan() }, 2000)
            }
        }

        override fun onMtuChanged(g: BluetoothGatt, mtu: Int, status: Int) {
            g.discoverServices()
        }

        override fun onServicesDiscovered(g: BluetoothGatt, status: Int) {
            val ch = g.getService(SERVICE_UUID)?.getCharacteristic(STATUS_UUID)
            if (ch == null) {
                // Another WardriveESP board (watch/ADV/etc), not the Zero.
                // Ignore it this session and keep searching.
                ignoredAddresses.add(g.device.address)
                setStatus("that was ${g.device.name ?: g.device.address}, not the Zero — searching again…")
                g.disconnect()
                return
            }
            g.setCharacteristicNotification(ch, true)
            val desc = ch.getDescriptor(CCCD)
            if (desc != null) {
                desc.value = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
                g.writeDescriptor(desc)
            }
            setStatus("subscribed, waiting for snapshots…")
        }

        @Deprecated("pre-33 callback")
        override fun onCharacteristicChanged(g: BluetoothGatt, ch: BluetoothGattCharacteristic) {
            if (ch.uuid == STATUS_UUID) handleSnapshot(ch.value)
        }

        override fun onCharacteristicChanged(
            g: BluetoothGatt, ch: BluetoothGattCharacteristic, value: ByteArray
        ) {
            if (ch.uuid == STATUS_UUID) handleSnapshot(value)
        }
    }

    private fun handleSnapshot(bytes: ByteArray?) {
        if (bytes == null || bytes.isEmpty()) return
        val json = String(bytes, Charsets.UTF_8)
        io.execute {
            try {
                val obj = JSONObject(json) // validate before posting
                // Phone owns GPS: inject fix state + speed, never coordinates.
                val fixAgeMs = SystemClock.elapsedRealtime() - lastFixAtMs
                val hasFix = lastFix != null && fixAgeMs < 10000
                obj.put("gps", hasFix)
                if (hasFix && lastFix!!.hasSpeed()) {
                    obj.put("speed_mph", Math.round(lastFix!!.speed * 2.23694))
                }
                val prefs = getSharedPreferences("companion", Context.MODE_PRIVATE)
                val url = prefs.getString("url", "https://wardrive.lunarhop.space/status")!!
                val token = prefs.getString("token", "")!!
                val conn = URL(url).openConnection() as HttpURLConnection
                conn.requestMethod = "POST"
                conn.connectTimeout = 5000
                conn.readTimeout = 5000
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/json")
                conn.setRequestProperty("Authorization", "Bearer $token")
                conn.outputStream.use { it.write(obj.toString().toByteArray(Charsets.UTF_8)) }
                val code = conn.responseCode
                val count = obj.optInt("count", -1)
                handler.post {
                    setStatus(
                        if (code == 200) "relaying · count $count · posted OK"
                        else "relay POST failed HTTP $code (check token)"
                    )
                }
            } catch (e: Exception) {
                handler.post { setStatus("post error: ${e.message}") }
            }
        }
    }
}
