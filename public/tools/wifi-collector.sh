#!/usr/bin/env bash
# SPECTRA-6G Wi-Fi collector (Linux).
#
# Records nearby Wi-Fi access points and a short gateway ping every few minutes and
# appends them to a CSV that Settings → Data → "Import Wi-Fi scans" reads.
# This is Wi-Fi proxy telemetry (2.4 / 5 / 6 GHz), not 6G measurements.
#
# Needs: iw. Uses nmcli (NetworkManager) to trigger a scan without root; without it,
# run as root so `iw scan` can scan. Nothing is sent anywhere: the CSV stays on this machine
# and contains nearby network names and hardware addresses (the importer hides them by default).
#
# Usage: wifi-collector.sh [-i wlan0] [-o wifi-scans.csv] [-n 300] [--once]
set -euo pipefail

IFACE="" OUT="wifi-scans.csv" INTERVAL=300 ONCE=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    -i) IFACE="$2"; shift 2 ;;
    -o) OUT="$2"; shift 2 ;;
    -n) INTERVAL="$2"; shift 2 ;;
    --once) ONCE=1; shift ;;
    -h|--help) sed -n '2,13p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

command -v iw >/dev/null || { echo "iw is required (apt install iw)" >&2; exit 1; }
if [[ -z "$IFACE" ]]; then
  IFACE=$(iw dev | awk '$1=="Interface"{print $2; exit}')
  [[ -n "$IFACE" ]] || { echo "No wireless interface found; pass -i" >&2; exit 1; }
fi
[[ "$INTERVAL" =~ ^[0-9]+$ && "$INTERVAL" -ge 60 ]] || { echo "-n must be at least 60 seconds" >&2; exit 2; }

HEADER="timestamp,interface,bssid,ssid,freq_mhz,signal_dbm,channel_util_255,station_count,connected,gateway_rtt_ms,gateway_loss_percent,channel_width_mhz"
if [[ -s "$OUT" ]]; then
  # Files from before channel width was recorded: add the column (older rows leave it empty).
  [[ "$(head -n1 "$OUT")" == "${HEADER%,*}" ]] && sed -i "1s/.*/$HEADER/" "$OUT"
else
  echo "$HEADER" > "$OUT"
fi

scan_once() {
  local ts connected gw rtt="" loss=""
  ts=$(date -u +%Y-%m-%dT%H:%M:%SZ)

  # Trigger a fresh scan: nmcli works unprivileged; fall back to iw (root).
  if command -v nmcli >/dev/null && nmcli dev wifi rescan ifname "$IFACE" >/dev/null 2>&1; then sleep 6
  elif iw dev "$IFACE" scan trigger >/dev/null 2>&1; then sleep 6
  fi

  local link connfreq
  link=$(iw dev "$IFACE" link 2>/dev/null || true)
  connected=$(awk '/^Connected to/{print tolower($3); exit}' <<<"$link")
  connfreq=$(awk '/^\tfreq:/{sub(/\..*/, "", $2); print $2; exit}' <<<"$link")
  gw=$(ip route show default dev "$IFACE" 2>/dev/null | awk '/default/{print $3; exit}' || true)
  if [[ -n "$connected" && -n "$gw" ]]; then
    local p
    p=$(ping -c 5 -i 0.3 -W 2 -q "$gw" 2>/dev/null || true)
    loss=$(sed -nE 's/.* ([0-9.]+)% packet loss.*/\1/p' <<<"$p")
    rtt=$(sed -nE 's#.*= [0-9.]+/([0-9.]+)/.*#\1#p' <<<"$p")
  fi

  iw dev "$IFACE" scan dump 2>/dev/null | awk -v ts="$ts" -v ifc="$IFACE" -v conn="$connected" -v connfreq="$connfreq" -v rtt="$rtt" -v loss="$loss" '
    function q(s) { gsub(/"/, "\"\"", s); return "\"" s "\"" }
    function flush() {
      if (bssid == "") return
      # Some routers reuse one hardware address on several bands: match the band in use too.
      c = (bssid == conn && (connfreq == "" || freq == connfreq)) ? "1" : "0"
      # Channel width from the HT / VHT operation elements; empty when neither is advertised.
      w = ""
      if (vht == "1") w = (seg2 > 0 ? 160 : 80); else if (vht == "2" || vht == "3") w = 160
      else if (ht) w = (htany && htoff ? 40 : 20)
      printf "%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s\n", ts, ifc, bssid, q(ssid), freq, sig, util, sta, c, (c == "1" ? rtt : ""), (c == "1" ? loss : ""), w
    }
    /^BSS / { flush(); bssid = tolower(substr($2, 1, 17)); ssid = ""; freq = ""; sig = ""; util = ""; sta = ""; ht = 0; htany = 0; htoff = 0; vht = ""; seg2 = 0; next }
    /^\tHT operation:/ { ht = 1; next }
    /\* secondary channel offset:/ { htoff = ($NF == "above" || $NF == "below"); next }
    /\* STA channel width:/ { htany = ($NF == "any"); next }
    /^\t\t \* channel width: [0-9]/ { s = $0; sub(/.*channel width: /, "", s); vht = substr(s, 1, 1); next }
    /\* center freq segment 2:/ { seg2 = $NF + 0; next }
    /^\tfreq:/ { freq = $2; sub(/\..*/, "", freq); next }
    /^\tsignal:/ { sig = $2; next }
    /^\tSSID:/ { s = $0; sub(/^\tSSID: ?/, "", s); ssid = s; next }
    /\* station count:/ { sta = $NF; next }
    /\* channel utilisation:/ { split($NF, a, "/"); util = a[1]; next }
    END { flush() }
  ' >> "$OUT"
}

echo "Collecting from $IFACE every ${INTERVAL}s into $OUT (Ctrl+C to stop)" >&2
while true; do
  scan_once
  echo "$(date -u +%H:%M:%SZ) $(($(wc -l < "$OUT") - 1)) rows" >&2
  [[ $ONCE -eq 1 ]] && break
  sleep "$INTERVAL"
done
