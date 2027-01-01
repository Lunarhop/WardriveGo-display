# Wardrive status BLE protocol (Zero -> phone companion)

- Service UUID: `7f3a0001-8c2e-4b6a-9d1f-2e5a6b7c8d90`
- Status characteristic UUID: `7f3a0002-8c2e-4b6a-9d1f-2e5a6b7c8d90`
  - Properties: READ + NOTIFY, no pairing/bonding required.
  - Value: UTF-8 JSON, one complete snapshot per notification, every ~2 s.
  - Keep payload under 450 bytes (top 3 recent, short board names) so it
    fits one BLE notification at negotiated MTU 512.
- Snapshot JSON (same shape the relay accepts; no precise GPS, ever):
  `{"count":1234,"bt":56,"rate":42,"elapsed_s":600,"gps":true,
    "boards":[{"name":"Zero","band":"2.4+BT","ok":true}],
    "recent":[{"ssid":"NETGEAR-5G","band":"5G","rssi":-61}]}`
- Companion POSTs each snapshot verbatim to
  `https://wardrive.lunarhop.space/status` with the relay bearer token
  entered in the app. Lens polls `/status.json`.
