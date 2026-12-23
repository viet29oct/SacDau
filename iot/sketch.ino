#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <DHT.h>
#include <time.h>

// Mô phỏng 1 trạm sạc 2 cổng, nói chuyện 2 chiều với server qua MQTT.
// Hợp đồng bản tin: docs/contracts.md mục 1. Luồng nghiệp vụ: docs/LUONG_NGHIEP_VU.md.
// Cùng máy trạng thái với backend/src/scripts/fake-station.js.
//   - Server gửi start/stop vào stations/<mã>/cmd, mạch trả ack và đóng/ngắt relay
//   - Nút bấm ngắn = cắm / rút súng sạc; nhấn giữ 2s = bật/tắt lỗi thiết bị (fault)
//   - Biến trở = công suất sạc trong giới hạn của phiên; vặn về 0 = xe đầy pin (vẫn "charging")
//   - DHT22 = nhiệt độ + độ ẩm; nhiệt độ >= 80°C thì mọi cổng vào fault

// ===== Cấu hình =====
// WiFi, broker, mật khẩu trạm nằm trong secrets.h (không commit).
// Lần đầu: copy secrets.example.h thành secrets.h rồi điền. Xem mosquitto/README.md.
// Broker bắt buộc đăng nhập; KHÔNG dùng broker công cộng không mật khẩu
// (vd broker.hivemq.com): ai cũng gửi được bản tin giả.
#include "secrets.h"

const char* STATION_ID = MQTT_USER;   // mã trạm = username MQTT (ACL stations/%u/...)

#define DHT_PIN   4
#define DHT_TYPE  DHT22
#define POT_PIN   34        // công suất khi cổng đang charging (dùng chung 2 cổng)

// Build env offline_test ghi đè bằng -D OFFLINE_CUTOFF_MS=60000UL để thử nhanh
#ifndef OFFLINE_CUTOFF_MS
#define OFFLINE_CUTOFF_MS 600000UL
#endif

#define HEARTBEAT_MS         5000UL
#define PLUG_WAIT_MS       120000UL   // start lúc chưa cắm: chờ cắm tối đa 2 phút
#define LONG_PRESS_MS        2000UL
#define DEBOUNCE_MS            30UL
#define DHT_READ_MS          2000UL   // DHT22 đọc tối đa ~0.5Hz
#define RECONNECT_MS         3000UL
#define OVERHEAT_C           80.0f
#define MAX_POWER_KW         22.0f    // công suất tối đa của mỗi cổng trên mạch
#define POWER_PUBLISH_KW      1.0f    // công suất đổi >= 1 kW -> gửi sớm, không chờ heartbeat
#define MIN_PUBLISH_GAP_MS  1000UL    // gửi sớm tối đa 1 bản tin/giây mỗi cổng
#define VALID_EPOCH  1700000000UL     // trước mốc này coi như chưa đồng bộ NTP
#define RECENT_COMMANDS         8
#define NO_SESSION            -1L

DHT dht(DHT_PIN, DHT_TYPE);
#if MQTT_USE_TLS
WiFiClientSecure netClient;
#else
WiFiClient netClient;
#endif
PubSubClient mqtt(netClient);

struct Port {
  int portId;
  int ledIdlePin;
  int ledChargingPin;
  int ledFaultPin;
  int buttonPin;
  int relayPin;
  int ledBluePin;              // giữ trụ: server gửi reserve/release
  const char* status;          // "idle" | "plugged" | "charging" | "finished" | "fault"
  bool plugged;
  long sessionId;              // NO_SESSION = null
  const char* stopReason;      // nullptr = null
  double energyKwh;            // cộng dồn mỗi vòng loop vài phần triệu kWh, float làm tròn mất
  float maxEnergyKwh;
  float chargeKw;              // min(maxPowerKw của lệnh, MAX_POWER_KW)
  bool waiting;                // đã nhận start nhưng chưa cắm súng
  unsigned long waitStartMs;
  bool faulty;                 // lỗi thiết bị bật bằng nhấn giữ nút
  bool clearSession;           // gửi xong bản tin kết thúc phiên thì bỏ sessionId
  // Chống dội nút bấm
  bool stablePressed;
  bool lastRawPressed;
  unsigned long lastRawChangeMs;
  unsigned long pressStartMs;
  // Gửi bản tin
  bool dirty;                  // đổi trạng thái chưa gửi được -> gửi ngay khi có kết nối
  unsigned long lastPublishMs;
  float lastPublishedKw;
};

Port ports[2] = {
  { 1, 16, 17, 18, 32, 25, 27, "idle", false, NO_SESSION, nullptr, 0, 0, 0, false, 0, false, false,
    false, false, 0, 0, true, 0, 0.0f },
  { 2, 19, 21, 22, 33, 26, 14, "idle", false, NO_SESSION, nullptr, 0, 0, 0, false, 0, false, false,
    false, false, 0, 0, true, 0, 0.0f },
};

// Nhớ ack của các lệnh gần nhất: broker gửi lặp (QoS 1) thì trả lại đúng ack cũ, không chạy lại
struct RecentAck {
  char commandId[48];
  char ack[160];
};
RecentAck recentAcks[RECENT_COMMANDS];
int recentNext = 0;

float temperature = NAN;
float humidity = NAN;
unsigned long lastDhtMs = 0;
unsigned long lastLoopMs = 0;
unsigned long lastWifiTryMs = 0;
unsigned long lastMqttTryMs = 0;
unsigned long mqttLostMs = 0;   // 0 = đang nối broker
bool mqttLost = true;

bool is(const Port &p, const char* s) {
  return strcmp(p.status, s) == 0;
}

bool overheated() {
  return !isnan(temperature) && temperature >= OVERHEAT_C;
}

void setStatus(Port &p, const char* newStatus) {
  if (strcmp(p.status, newStatus) == 0) return;
  Serial.printf("[port %d] %s -> %s\n", p.portId, p.status, newStatus);
  p.status = newStatus;
  p.dirty = true;   // publish ngay, không chờ heartbeat
}

// Rút súng hoặc hết hạn chờ cắm: bản tin idle mang sessionId lần cuối rồi bỏ
void endSession(Port &p) {
  if (p.sessionId != NO_SESSION) p.clearSession = true;
  p.dirty = true;
}

// ===== Kết nối (không chặn loop: nút bấm vẫn hoạt động khi mất mạng) =====
void ensureWifi(unsigned long nowMs) {
  if (WiFi.status() == WL_CONNECTED) return;
  if (nowMs - lastWifiTryMs < RECONNECT_MS && lastWifiTryMs != 0) return;
  lastWifiTryMs = nowMs;
  Serial.println("[wifi] dang ket noi lai...");
  WiFi.disconnect();
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
}

void ensureMqtt(unsigned long nowMs) {
  if (mqtt.connected()) {
    mqttLost = false;
    return;
  }
  if (!mqttLost) {
    mqttLost = true;
    mqttLostMs = nowMs;
    Serial.println("[mqtt] mat ket noi");
  }
  if (WiFi.status() != WL_CONNECTED) return;
  if (nowMs - lastMqttTryMs < RECONNECT_MS && lastMqttTryMs != 0) return;
  lastMqttTryMs = nowMs;
  String clientId = String("esp32-") + STATION_ID;
  Serial.print("[mqtt] dang ket noi... ");
  // clean session: broker không giữ subscription cũ nên phải subscribe lại mỗi lần nối
  if (mqtt.connect(clientId.c_str(), MQTT_USER, MQTT_PASS)) {
    Serial.println("OK");
    mqttLost = false;
    String cmdTopic = String("stations/") + STATION_ID + "/cmd";
    mqtt.subscribe(cmdTopic.c_str(), 1);
    for (auto &p : ports) p.dirty = true;   // vừa kết nối lại: gửi ngay trạng thái hiện tại
  } else {
    // rc=5: sai user/password hoặc không có quyền (ACL)
    Serial.printf("that bai, rc=%d\n", mqtt.state());
  }
}

// ===== Bản tin =====
bool clockSynced() {
  return time(nullptr) > (time_t)VALID_EPOCH;
}

String isoTimestamp() {
  time_t now = time(nullptr);
  struct tm timeinfo;
  gmtime_r(&now, &timeinfo);
  char buf[25];
  strftime(buf, sizeof(buf), "%Y-%m-%dT%H:%M:%SZ", &timeinfo);
  return String(buf);
}

float currentPowerKw(const Port &p) {
  if (!is(p, "charging")) return 0.0f;
  int raw = analogRead(POT_PIN);                 // 0..4095
  return (raw / 4095.0f) * p.chargeKw;
}

bool publishStatus(Port &p) {
  if (!mqtt.connected()) return false;

  JsonDocument doc;
  doc["stationId"] = STATION_ID;
  doc["portId"] = p.portId;
  doc["status"] = p.status;
  if (p.sessionId == NO_SESSION) doc["sessionId"] = nullptr;
  else doc["sessionId"] = p.sessionId;
  if (p.stopReason) doc["stopReason"] = p.stopReason;
  else doc["stopReason"] = nullptr;
  float kw = currentPowerKw(p);
  doc["powerKw"] = roundf(kw * 100) / 100;
  doc["energyKwh"] = round(p.energyKwh * 1000) / 1000;
  if (isnan(temperature)) doc["temperature"] = nullptr;
  else doc["temperature"] = roundf(temperature * 10) / 10;
  if (isnan(humidity)) doc["humidity"] = nullptr;
  else doc["humidity"] = roundf(humidity * 10) / 10;
  // Chưa đồng bộ NTP -> gửi null, server tự dùng giờ của server (contract)
  if (clockSynced()) doc["timestamp"] = isoTimestamp();
  else doc["timestamp"] = nullptr;

  char payload[512];
  serializeJson(doc, payload, sizeof(payload));
  String topic = String("stations/") + STATION_ID + "/status";
  bool ok = mqtt.publish(topic.c_str(), payload);
  Serial.printf("[pub] %s -> %s : %s\n", topic.c_str(), ok ? "OK" : "FAIL", payload);
  if (ok) {
    p.lastPublishedKw = kw;
    if (p.clearSession) {
      p.sessionId = NO_SESSION;
      p.clearSession = false;
    }
  }
  return ok;
}

void publishAck(const char* ack) {
  String topic = String("stations/") + STATION_ID + "/ack";
  bool ok = mqtt.publish(topic.c_str(), ack);
  Serial.printf("[ack] %s : %s\n", ok ? "OK" : "FAIL", ack);
}

// ===== Máy trạng thái =====
void plug(Port &p) {
  if (p.plugged) return;
  p.plugged = true;
  if (!is(p, "idle")) return;   // đang fault: chỉ nhớ là đã cắm
  if (p.waiting) {
    p.waiting = false;
    setStatus(p, "charging");
  } else {
    setStatus(p, "plugged");
  }
}

void unplug(Port &p) {
  if (!p.plugged) return;
  p.plugged = false;
  if (is(p, "plugged")) {
    setStatus(p, "idle");
  } else if (is(p, "charging")) {
    p.stopReason = "unplugged";
    setStatus(p, "idle");
    endSession(p);
  } else if (is(p, "finished")) {
    setStatus(p, "idle");
    endSession(p);
  }
}

void checkFault(Port &p) {
  bool bad = overheated() || p.faulty;
  if (bad && !is(p, "fault")) {
    if (is(p, "charging")) p.stopReason = overheated() ? "over_temp" : "fault";
    if (p.waiting) {
      // TODO(spec): phiếu không nói phiên đang chờ cắm gặp fault; tạm huỷ chờ, ghi stopReason như đang sạc
      p.waiting = false;
      p.stopReason = overheated() ? "over_temp" : "fault";
    }
    setStatus(p, "fault");
  } else if (!bad && is(p, "fault")) {
    setStatus(p, p.plugged ? "plugged" : "idle");
  }
}

void updateSession(Port &p, unsigned long nowMs, unsigned long deltaMs) {
  if (is(p, "charging")) {
    if (mqttLost && nowMs - mqttLostMs > OFFLINE_CUTOFF_MS) {
      p.stopReason = "offline_timeout";   // gửi khi nối lại (dirty)
      setStatus(p, "finished");
      return;
    }
    p.energyKwh += currentPowerKw(p) * (deltaMs / 3600000.0);   // chỉ tăng trong phiên
    if (p.energyKwh >= p.maxEnergyKwh) {
      p.energyKwh = p.maxEnergyKwh;
      p.stopReason = "energy_limit";
      setStatus(p, "finished");
    }
  // waitStartMs lấy millis() trong callback MQTT, có thể lớn hơn nowMs của vòng loop này một chút:
  // so có dấu, không thì phép trừ unsigned tràn thành số rất lớn và huỷ ngay khi vừa nhận lệnh
  } else if (is(p, "idle") && p.waiting && (long)(nowMs - p.waitStartMs) > (long)PLUG_WAIT_MS) {
    p.waiting = false;
    p.stopReason = "plug_timeout";
    endSession(p);
    // Mất broker thì không gửi được bản tin kèm sessionId, vẫn bỏ phiên để nhận start mới
    if (!mqtt.connected()) {
      p.sessionId = NO_SESSION;
      p.clearSession = false;
    }
  }
}

// ===== Lệnh từ server =====
Port* findPort(int portId) {
  for (auto &p : ports) if (p.portId == portId) return &p;
  return nullptr;
}

bool isNumber(JsonVariantConst v) {
  return v.is<long>() || v.is<float>();
}

// Trả reason khi từ chối, nullptr khi nhận lệnh
const char* decide(JsonDocument &cmd, Port* p, unsigned long nowMs) {
  const char* action = cmd["action"] | "";
  bool known = strcmp(action, "start") == 0 || strcmp(action, "stop") == 0
               || strcmp(action, "reserve") == 0 || strcmp(action, "release") == 0;
  if (!p || !known) return "bad_command";

  if (strcmp(action, "start") == 0) {
    if (!cmd["sessionId"].is<long>() || !isNumber(cmd["maxEnergyKwh"]) || !isNumber(cmd["maxPowerKw"])) {
      return "bad_command";
    }
    // Server chỉ gửi start khi lượt giữ đã xong, nên bị từ chối cũng phải tắt đèn giữ trụ
    digitalWrite(p->ledBluePin, LOW);
    if (is(*p, "fault")) return overheated() ? "over_temp" : "fault";
    if (is(*p, "charging") || p->waiting) return "busy";
    p->energyKwh = 0;
    p->sessionId = cmd["sessionId"].as<long>();
    p->stopReason = nullptr;
    p->maxEnergyKwh = cmd["maxEnergyKwh"].as<float>();
    p->chargeKw = min(cmd["maxPowerKw"].as<float>(), MAX_POWER_KW);
    p->clearSession = false;
    if (is(*p, "idle")) {
      p->waiting = true;
      p->waitStartMs = nowMs;
      p->dirty = true;
    } else {
      setStatus(*p, "charging");
    }
    return nullptr;
  }

  if (strcmp(action, "stop") == 0) {
    bool running = is(*p, "charging") || p->waiting;
    if (!running || !cmd["sessionId"].is<long>() || cmd["sessionId"].as<long>() != p->sessionId) {
      return "wrong_session";
    }
    p->stopReason = "remote_stop";
    if (p->waiting) {
      // TODO(spec): phiếu không nói khi nào bỏ sessionId sau stop lúc chờ cắm; tạm bỏ sau bản tin này như plug_timeout
      p->waiting = false;
      endSession(*p);
    } else {
      setStatus(*p, "finished");
    }
    return nullptr;
  }

  // reserve/release: chỉ bật/tắt LED xanh dương
  digitalWrite(p->ledBluePin, strcmp(action, "reserve") == 0);
  return nullptr;
}

void onMqttMessage(char* topic, byte* payload, unsigned int length) {
  JsonDocument cmd;
  // Ép kiểu const char* để ArduinoJson chép chuỗi: buffer nhận sẽ bị ghi đè khi publish ack
  DeserializationError err = deserializeJson(cmd, (const char*)payload, length);
  if (err || !cmd["commandId"].is<const char*>() || cmd["portId"].isNull()) {
    Serial.println("[cmd] JSON hong hoac thieu commandId/portId, bo qua");
    return;
  }
  const char* commandId = cmd["commandId"];
  Serial.printf("[cmd] %s cong %d phien %ld\n", (const char*)(cmd["action"] | "?"),
                cmd["portId"].as<int>(), cmd["sessionId"] | NO_SESSION);

  for (auto &r : recentAcks) {
    if (r.commandId[0] && strcmp(r.commandId, commandId) == 0) {
      publishAck(r.ack);
      return;
    }
  }

  Port* p = cmd["portId"].is<int>() ? findPort(cmd["portId"].as<int>()) : nullptr;
  const char* reason = decide(cmd, p, millis());

  JsonDocument ack;
  ack["commandId"] = commandId;
  ack["portId"] = cmd["portId"];
  ack["result"] = reason ? "rejected" : "accepted";
  if (reason) ack["reason"] = reason;
  else ack["reason"] = nullptr;

  RecentAck &slot = recentAcks[recentNext];
  recentNext = (recentNext + 1) % RECENT_COMMANDS;
  strlcpy(slot.commandId, commandId, sizeof(slot.commandId));
  serializeJson(ack, slot.ack, sizeof(slot.ack));
  publishAck(slot.ack);
}

// ===== Nút bấm (có chống dội) =====
void onRelease(Port &p, unsigned long heldMs) {
  if (heldMs >= LONG_PRESS_MS) {
    p.faulty = !p.faulty;                  // bật/tắt lỗi thiết bị
    checkFault(p);
  } else if (p.plugged) {
    unplug(p);
  } else {
    plug(p);
  }
}

void updateButton(Port &p, unsigned long nowMs) {
  bool raw = (digitalRead(p.buttonPin) == LOW);
  if (raw != p.lastRawPressed) {
    p.lastRawPressed = raw;
    p.lastRawChangeMs = nowMs;
  }
  if (nowMs - p.lastRawChangeMs < DEBOUNCE_MS || raw == p.stablePressed) return;

  p.stablePressed = raw;
  if (raw) {
    p.pressStartMs = nowMs;
  } else {
    onRelease(p, nowMs - p.pressStartMs);
  }
}

void updateOutputs(const Port &p, unsigned long nowMs) {
  bool blink = (nowMs / 500) % 2;   // 1 Hz
  digitalWrite(p.ledIdlePin,     is(p, "idle") || (is(p, "plugged") && blink));
  digitalWrite(p.ledChargingPin, is(p, "charging") || (is(p, "finished") && blink));
  digitalWrite(p.ledFaultPin,    is(p, "fault"));
  // An toàn điện: chỉ đóng relay khi đang sạc, mọi trạng thái khác đều ngắt
  digitalWrite(p.relayPin,       is(p, "charging") ? HIGH : LOW);
}

void setup() {
  Serial.begin(115200);
  Serial.printf("OFFLINE_CUTOFF_MS=%lu\n", (unsigned long)OFFLINE_CUTOFF_MS);
  dht.begin();

  for (auto &p : ports) {
    pinMode(p.ledIdlePin, OUTPUT);
    pinMode(p.ledChargingPin, OUTPUT);
    pinMode(p.ledFaultPin, OUTPUT);
    pinMode(p.relayPin, OUTPUT);
    digitalWrite(p.relayPin, LOW);
    pinMode(p.ledBluePin, OUTPUT);
    digitalWrite(p.ledBluePin, LOW);
    pinMode(p.buttonPin, INPUT_PULLUP);
  }

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  configTime(0, 0, "pool.ntp.org");   // giờ UTC cho field timestamp (đồng bộ chạy nền)

#if MQTT_USE_TLS
  // Mã hoá kênh truyền nhưng chưa kiểm tra chứng chỉ server (đủ cho demo).
  // Triển khai thật: netClient.setCACert(<chứng chỉ gốc của broker>) để chống giả mạo broker.
  netClient.setInsecure();
#endif
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setBufferSize(512);
  mqtt.setCallback(onMqttMessage);
  mqtt.setKeepAlive(15);
  lastLoopMs = millis();
  mqttLostMs = lastLoopMs;
}

void loop() {
  unsigned long nowMs = millis();
  ensureWifi(nowMs);
  ensureMqtt(nowMs);
  mqtt.loop();

  unsigned long deltaMs = nowMs - lastLoopMs;
  lastLoopMs = nowMs;

  if (nowMs - lastDhtMs >= DHT_READ_MS || lastDhtMs == 0) {
    lastDhtMs = nowMs;
    float t = dht.readTemperature();
    if (isnan(t)) Serial.println("[dht] doc nhiet do that bai");
    temperature = t;
    humidity = dht.readHumidity();
  }

  for (auto &p : ports) {
    checkFault(p);
    updateButton(p, nowMs);
    updateSession(p, nowMs, deltaMs);
    updateOutputs(p, nowMs);

    // Gửi ngay khi đổi trạng thái hoặc công suất đổi rõ; ngoài ra gửi heartbeat định kỳ
    bool powerMoved = fabsf(currentPowerKw(p) - p.lastPublishedKw) >= POWER_PUBLISH_KW
                      && nowMs - p.lastPublishMs >= MIN_PUBLISH_GAP_MS;
    if (p.dirty || powerMoved || nowMs - p.lastPublishMs >= HEARTBEAT_MS) {
      if (publishStatus(p)) {
        p.dirty = false;
        p.lastPublishMs = nowMs;
      }
    }
  }
}
