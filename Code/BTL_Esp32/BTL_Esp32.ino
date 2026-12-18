#include <WiFi.h>
#include <Wire.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <WiFiManager.h>
#include <Preferences.h>
#include <ArduinoOTA.h>
#include <time.h>

// --- CẤU HÌNH ĐỊNH DANH & PHẦN CỨNG ---
#define DEVICE_ID     "esp32_01"
#define AP_NAME       "ESP32-CuaTuDong-Config"
#define SLAVE_ADDR    0x08
#define RESET_BTN_PIN 0

// Cấu hình riêng của thiết bị. Sao chép mqtt_secrets.example.h thành mqtt_secrets.h.
#include "mqtt_secrets.h"
const int MQTT_PORT = 8883;
#define USE_INSECURE_TLS 0

// Chứng chỉ CA công khai để xác thực máy chủ EMQX.
const char* EMQX_ROOT_CA = R"EOF(
-----BEGIN CERTIFICATE-----
MIIDjjCCAnagAwIBAgIQAzrx5qcRqaC7KGSxHQn65TANBgkqhkiG9w0BAQsFADBh
MQswCQYDVQQGEwJVUzEVMBMGA1UEChMMRGlnaUNlcnQgSW5jMRkwFwYDVQQLExB3
d3cuZGlnaWNlcnQuY29tMSAwHgYDVQQDExdEaWdpQ2VydCBHbG9iYWwgUm9vdCBH
MjAeFw0xMzA4MDExMjAwMDBaFw0zODAxMTUxMjAwMDBaMGExCzAJBgNVBAYTAlVT
MRUwEwYDVQQKEwxEaWdpQ2VydCBJbmMxGTAXBgNVBAsTEHd3dy5kaWdpY2VydC5j
b20xIDAeBgNVBAMTF0RpZ2lDZXJ0IEdsb2JhbCBSb290IEcyMIIBIjANBgkqhkiG
9w0BAQEFAAOCAQ8AMIIBCgKCAQEAuzfNNNx7a8myaJCtSnX/RrohCgiN9RlUyfuI
2/Ou8jqJkTx65qsGGmvPrC3oXgkkRLpimn7Wo6h+4FR1IAWsULecYxpsMNzaHxmx
1x7e/dfgy5SDN67sH0NO3Xss0r0upS/kqbitOtSZpLYl6ZtrAGCSYP9PIUkY92eQ
q2EGnI/yuum06ZIya7XzV+hdG82MHauVBJVJ8zUtluNJbd134/tJS7SsVQepj5Wz
tCO7TG1F8PapspUwtP1MVYwnSlcUfIKdzXOS0xZKBgyMUNGPHgm+F6HmIcr9g+UQ
vIOlCsRnKPZzFBQ9RnbDhxSJITRNrw9FDKZJobq7nMWxM4MphQIDAQABo0IwQDAP
BgNVHRMBAf8EBTADAQH/MA4GA1UdDwEB/wQEAwIBhjAdBgNVHQ4EFgQUTiJUIBiV
5uNu5g/6+rkS7QYXjzkwDQYJKoZIhvcNAQELBQADggEBAGBnKJRvDkhj6zHd6mcY
1Yl9PMWLSn/pvtsrF9+wX3N3KjITOYFnQoQj8kVnNeyIv/iPsGEMNKSuIEyExtv4
NeF22d+mQrvHRAiGfzZ0JFrabA0UWTW98kndth/Jsw1HKj2ZL7tcu7XUIOGZX1NG
Fdtom/DzMNU+MeKNhJ7jitralj41E6Vf8PlwUHBHQRFXGU7Aj64GxJUTFy8bJZ91
8rGOmaFvE7FBcf6IKshPECBV1/MUReXgRPTqh5Uykw7+U0b6LJ3/iyK5S9kJRaTe
pLiaWN0bfVKfjllDiIGknibVb63dDcY3fe0Dkhvld1927jyNxF1WW6LZZm6zNTfl
MrY=
-----END CERTIFICATE-----
)EOF";

// --- TOPICS CHUẨN THEO QUY ƯỚC ---
const char* TOPIC_SENSOR      = "btl/" DEVICE_ID "/sensor";
const char* TOPIC_LED_SET     = "btl/" DEVICE_ID "/led/set";
const char* TOPIC_LED_STATE   = "btl/" DEVICE_ID "/led/state";
const char* TOPIC_DOOR_SET    = "btl/" DEVICE_ID "/door/set";
const char* TOPIC_DOOR_STATE  = "btl/" DEVICE_ID "/door/state";
const char* TOPIC_WIFI_SET    = "btl/" DEVICE_ID "/wifi/set";
const char* TOPIC_WIFI_RESULT = "btl/" DEVICE_ID "/wifi/result";
const char* TOPIC_STATUS      = "btl/" DEVICE_ID "/status";
const char* TOPIC_WIFI_INFO   = "btl/" DEVICE_ID "/wifi/info";

// Topic tùy chỉnh phần cứng (giữ tương thích tính năng PWM / cảm biến)
const char* TOPIC_CFG_MOTOR   = "btl/" DEVICE_ID "/config/motor";
const char* TOPIC_CFG_LIGHT   = "btl/" DEVICE_ID "/config/light";
const char* TOPIC_CFG_SENSOR  = "btl/" DEVICE_ID "/config/sensor";

// --- CÁC MỐC THỜI GIAN CHUẨN ---
const unsigned long SENSOR_PUBLISH_MS     = 5000UL;   // Gửi JSON cảm biến mỗi 5 giây
const unsigned long I2C_POLL_MS           = 200UL;    // Quét nhanh ACK & cache cảm biến
const unsigned long WIFI_INFO_MS          = 30000UL;  // Cập nhật SSID/IP/RSSI mỗi 30 giây
const unsigned long MQTT_RETRY_MS         = 5000UL;   // Thử nối lại MQTT mỗi 5 giây
const unsigned long WIFI_RETRY_MS         = 15000UL;  // Thử nối lại Wi-Fi mỗi 15 giây
const unsigned long WIFI_LOST_TO_AP_MS    = 60000UL;  // Mất Wi-Fi 60s liên tục -> mở AP
const unsigned long AP_PORTAL_TIMEOUT_MS  = 300000UL; // Chỉ giới hạn khi có mạng cũ để thử lại
const unsigned long SWITCH_WIFI_PHASE_MS  = 25000UL;  // Chờ kết nối Wi-Fi mới tối đa 25s
const unsigned long SWITCH_MQTT_PHASE_MS  = 20000UL;  // Chờ kiểm chứng MQTT trên Wi-Fi mới tối đa 20s
const unsigned long ROLLBACK_TIMEOUT_MS   = 40000UL;  // Thời gian tối đa quay về Wi-Fi cũ

WiFiClientSecure espClient;
PubSubClient mqttClient(espClient);
WiFiManager wm;
Preferences prefs;

enum NetState {
  NET_NORMAL,
  NET_AP_PORTAL,
  NET_SWITCHING_WIFI,
  NET_ROLLBACK_WIFI
};

NetState netState = NET_NORMAL;
bool otaStarted = false;
bool ntpStarted = false;

// --- LƯU TRỮ WI-FI AN TOÀN TRONG NVS ---
String savedSsid = "";
String savedPass = "";

// Biến phục vụ đổi Wi-Fi từ xa & rollback (R7)
String backupSsid = "";
String backupPass = "";
String targetSsid = "";
String targetPass = "";
String switchCmdId = "";
uint8_t switchPhase = 0; // 0 = chờ Wi-Fi, 1 = chờ MQTT
unsigned long switchPhaseStart = 0;
unsigned long rollbackStartTime = 0;
bool hasPendingWifiResult = false;
String pendingWifiResult = "";

// Biến theo dõi mất mạng & AP
unsigned long wifiLostSince = 0;
unsigned long lastWifiRetry = 0;
unsigned long lastMqttAttempt = 0;
unsigned long lastNtpLog = 0;
unsigned long apStartTime = 0;

// Biến timer vòng lặp chính
unsigned long lastI2cPoll = 0;
unsigned long lastSensorPub = 0;
unsigned long lastWifiInfoPub = 0;
unsigned long btnPressTime = 0;

// --- CACHE DỮ LIỆU CẢM BIẾN TỪ ARDUINO ---
const unsigned long I2C_STALE_MS = 2000UL; // Mất 10 lượt đọc liên tiếp
unsigned long lastSensorFrame = 0;
bool hasSensorData = false;
String lastTempStr = "E";
String lastHumStr  = "E";
int lastPir  = 0;
int lastDoor = 0;
int lastLed  = 0;

// --- HÀM HỖ TRỢ JSON (KHÔNG CẦN CÀI ARDUINOJSON) ---
String jsonEscape(const String& s) {
  String out = "";
  out.reserve(s.length() + 4);
  for (size_t i = 0; i < s.length(); i++) {
    char c = s[i];
    if (c == '\\') out += "\\\\";
    else if (c == '\"') out += "\\\"";
    else if ((uint8_t)c >= 0x20) out += c;
  }
  return out;
}

String extractJsonValue(const String& json, const char* key) {
  String pattern = "\"" + String(key) + "\"";
  int keyPos = json.indexOf(pattern);
  if (keyPos < 0) return "";
  int colonPos = json.indexOf(':', keyPos + pattern.length());
  if (colonPos < 0) return "";

  int i = colonPos + 1;
  while (i < (int)json.length() && (json[i] == ' ' || json[i] == '\t' || json[i] == '\r' || json[i] == '\n')) {
    i++;
  }
  if (i >= (int)json.length()) return "";

  if (json[i] == '\"') {
    i++;
    String val = "";
    while (i < (int)json.length()) {
      char c = json[i++];
      if (c == '\\' && i < (int)json.length()) {
        val += json[i++];
      } else if (c == '\"') {
        break;
      } else {
        val += c;
      }
    }
    return val;
  }

  int end = i;
  while (end < (int)json.length() && json[end] != ',' && json[end] != '}' &&
         json[end] != ' ' && json[end] != '\r' && json[end] != '\n') {
    end++;
  }
  return json.substring(i, end);
}

// --- LƯU / ĐỌC WI-FI TRONG PREFERENCES ---
void loadWifiFromNVS() {
  prefs.begin("wifi_cfg", true);
  savedSsid = prefs.getString("ssid", "");
  savedPass = prefs.getString("pass", "");
  prefs.end();
}

void saveWifiToNVS(const String& ssid, const String& pass) {
  prefs.begin("wifi_cfg", false);
  prefs.putString("ssid", ssid);
  prefs.putString("pass", pass);
  prefs.end();
}

// Ngắt chủ động không kích hoạt LWT. Báo offline trước khi rời mạng.
void disconnectMqtt() {
  if (!mqttClient.connected()) return;
  mqttClient.publish(TOPIC_STATUS, "offline", true);
  mqttClient.disconnect();
}

void clearWifiAndRestart() {
  disconnectMqtt();
  Serial.println("Xoa cau hinh Wi-Fi va khoi dong lai vao che do AP...");
  prefs.begin("wifi_cfg", false);
  prefs.clear();
  prefs.end();
  wm.resetSettings();
  delay(300);
  ESP.restart();
}

// --- GIAO TIẾP I2C VỚI ARDUINO ---
void guiChuoiI2C(const String& cmd) {
  Wire.beginTransmission(SLAVE_ADDR);
  Wire.write((const uint8_t*)cmd.c_str(), cmd.length());
  Wire.endTransmission();
  Serial.printf("[I2C -> A] %s\n", cmd.c_str());
}

void publishLedState(const String& cmdId, int state) {
  if (!mqttClient.connected()) return;
  String payload = "{\"cmdId\":\"" + jsonEscape(cmdId) + "\",\"state\":" + String(state) + "}";
  mqttClient.publish(TOPIC_LED_STATE, payload.c_str(), false);
  Serial.printf("[MQTT -> LED STATE] %s\n", payload.c_str());
}

void publishDoorState(const String& cmdId, int state) {
  if (!mqttClient.connected()) return;
  String payload = "{\"cmdId\":\"" + jsonEscape(cmdId) + "\",\"state\":" + String(state) + "}";
  mqttClient.publish(TOPIC_DOOR_STATE, payload.c_str(), false);
  Serial.printf("[MQTT -> DOOR STATE] %s\n", payload.c_str());
}

void publishWifiInfo() {
  if (!mqttClient.connected() || WiFi.status() != WL_CONNECTED) return;
  String payload = "{\"ssid\":\"" + jsonEscape(WiFi.SSID()) +
                   "\",\"ip\":\"" + WiFi.localIP().toString() +
                   "\",\"rssi\":" + String(WiFi.RSSI()) + "}";
  mqttClient.publish(TOPIC_WIFI_INFO, payload.c_str(), true);
}

void publishSensorJson() {
  if (!mqttClient.connected()) return;
  // Kiểm tra cả tuổi của khung, kể cả khi vòng lặp vừa bị chặn bởi mạng.
  if (millis() - lastSensorFrame >= I2C_STALE_MS) {
    hasSensorData = false;
    mqttClient.publish(TOPIC_SENSOR, "{\"deviceId\":\"" DEVICE_ID "\",\"err\":[\"i2c\"]}", false);
    return;
  }
  if (!hasSensorData) return;

  bool tempErr = (lastTempStr == "E");
  bool humErr  = (lastHumStr == "E");
  String tempJson = (tempErr || lastTempStr == "OFF") ? "null" : lastTempStr;
  String humJson  = (humErr  || lastHumStr  == "OFF") ? "null" : lastHumStr;

  String errArr = "[";
  if (tempErr) errArr += "\"temp\"";
  if (tempErr && humErr) errArr += ",";
  if (humErr) errArr += "\"hum\"";
  errArr += "]";

  String payload = "{\"deviceId\":\"" DEVICE_ID
                   "\",\"temp\":" + tempJson +
                   ",\"hum\":" + humJson +
                   ",\"pir\":" + String(lastPir) +
                   ",\"door\":" + String(lastDoor) +
                   ",\"led\":" + String(lastLed) +
                   ",\"err\":" + errArr + "}";

  mqttClient.publish(TOPIC_SENSOR, payload.c_str(), false);
  Serial.printf("[MQTT -> SENSOR] %s\n", payload.c_str());
}

// --- ĐỌC & PHÂN LOẠI GÓI TIN TỪ ARDUINO ---
bool validDhtField(const String& field) {
  if (field == "E" || field == "OFF") return true;
  int i = field.startsWith("-") ? 1 : 0;
  if (!isDigit(field[i])) return false;
  bool dot = false;
  for (; i < field.length(); i++) {
    if (field[i] == '.' && !dot && i + 1 < field.length()) dot = true;
    else if (!isDigit(field[i])) return false;
  }
  return true;
}

bool validBit(char c) {
  return c == '0' || c == '1';
}

void docI2CTuArduino() {
  Wire.requestFrom((uint8_t)SLAVE_ADDR, (uint8_t)32);
  String line = "";
  while (Wire.available()) {
    char c = (char)Wire.read();
    if (c == '\0' || c == '\n' || (uint8_t)c == 255) break;
    line += c;
  }
  line.trim();
  if (line.length() == 0) {
    hasSensorData = false;
    return;
  }

  // 1. Gói dữ liệu cảm biến: "S,<temp>,<hum>,<pir>,<door>,<led>"
  if (line.startsWith("S,")) {
    int i1 = line.indexOf(',', 2);
    int i2 = line.indexOf(',', i1 + 1);
    int i3 = line.indexOf(',', i2 + 1);
    int i4 = line.indexOf(',', i3 + 1);
    hasSensorData = false;
    if (i1 <= 2 || i2 <= i1 + 1 || i3 != i2 + 2 || i4 != i3 + 2 ||
        line.length() != i4 + 2 || !validBit(line[i2 + 1]) ||
        !validBit(line[i3 + 1]) || !validBit(line[i4 + 1])) return;
    String temp = line.substring(2, i1);
    String hum = line.substring(i1 + 1, i2);
    if (!validDhtField(temp) || !validDhtField(hum)) return;
    lastTempStr = temp;
    lastHumStr = hum;
    lastPir = line[i2 + 1] - '0';
    lastDoor = line[i3 + 1] - '0';
    lastLed = line[i4 + 1] - '0';
    lastSensorFrame = millis();
    hasSensorData = true;
    return;
  }

  Serial.printf("[I2C <- A] %s\n", line.c_str());

  // 2. Phản hồi lệnh Cửa: "AD,<cmdId>,<doorState>,<ledState>"
  if (line.startsWith("AD,")) {
    int i1 = line.indexOf(',', 3);
    int i2 = line.indexOf(',', i1 + 1);
    if (i1 > 3 && i2 == i1 + 2 && line.length() == i2 + 2 &&
        validBit(line[i1 + 1]) && validBit(line[i2 + 1])) {
      String cmdId = line.substring(3, i1);
      int doorSt   = line.substring(i1 + 1, i2).toInt();
      int ledSt    = line.substring(i2 + 1).toInt();
      lastDoor = doorSt;
      lastLed  = ledSt;
      publishDoorState(cmdId, doorSt);
      publishLedState("sync", ledSt);
    }
    return;
  }

  // 3. Phản hồi LED / Sync / Nút vật lý: "A,<cmdId>,<ledState>[,<doorState>]"
  if (line.startsWith("A,")) {
    int i1 = line.indexOf(',', 2);
    if (i1 <= 2) return;
    String cmdId = line.substring(2, i1);
    int i2 = line.indexOf(',', i1 + 1);
    if (!validBit(line[i1 + 1])) return;
    if (i2 > i1) {
      if (i2 != i1 + 2 || line.length() != i2 + 2 || !validBit(line[i2 + 1])) return;
      int ledSt  = line.substring(i1 + 1, i2).toInt();
      int doorSt = line.substring(i2 + 1).toInt();
      lastLed  = ledSt;
      lastDoor = doorSt;
      publishLedState(cmdId, ledSt);
      publishDoorState(cmdId, doorSt);
    } else {
      if (line.length() != i1 + 2) return;
      int ledSt = line.substring(i1 + 1).toInt();
      lastLed = ledSt;
      publishLedState(cmdId, ledSt);
    }
  }
}

// --- CỔNG CẤU HÌNH WI-FI KHÔNG CHẶN ---
void startApPortal() {
  Serial.printf("[AP] Mo diem phat Wi-Fi: %s (192.168.4.1)\n", AP_NAME);
  disconnectMqtt();
  WiFi.disconnect(false);
  WiFi.persistent(true);
  wm.setConfigPortalBlocking(false);
  // loop() quản lý thời hạn. Không tự đóng AP khi chưa có SSID dự phòng.
  wm.setConfigPortalTimeout(0);
  wm.setConnectTimeout(15);
  wm.setBreakAfterConfig(false);
  wm.startConfigPortal(AP_NAME);
  apStartTime = millis();
  netState = NET_AP_PORTAL;
}

void stopApAndReturnSta(bool retrySaved) {
  wm.stopConfigPortal();
  WiFi.persistent(false);
  WiFi.setAutoReconnect(false);
  WiFi.mode(WIFI_STA);
  if (retrySaved && savedSsid.length() > 0) {
    WiFi.begin(savedSsid.c_str(), savedPass.c_str());
    wifiLostSince = millis();
    lastWifiRetry = millis();
  }
  netState = NET_NORMAL;
}

// --- ĐỔI WI-FI TỪ XA AN TOÀN (BACKUP & ROLLBACK) ---
void startRollbackWifi(const String& reason) {
  Serial.printf("[WIFI] Doi mang that bai (%s) -> Quay ve mang cu: %s\n",
                reason.c_str(), backupSsid.c_str());
  pendingWifiResult = "{\"cmdId\":\"" + jsonEscape(switchCmdId) +
                      "\",\"ok\":false,\"ssid\":\"" + jsonEscape(targetSsid) +
                      "\",\"reason\":\"" + jsonEscape(reason) + "\"}";
  hasPendingWifiResult = true;

  WiFi.persistent(false);
  WiFi.disconnect(false);
  WiFi.mode(WIFI_STA);
  if (backupSsid.length() > 0) {
    WiFi.begin(backupSsid.c_str(), backupPass.c_str());
  }
  rollbackStartTime = millis();
  lastWifiRetry = millis();
  lastMqttAttempt = 0;
  netState = NET_ROLLBACK_WIFI;
}

void startRemoteWifiSwitch(const String& cmdId, const String& newSsid, const String& newPass) {
  if (netState == NET_SWITCHING_WIFI || netState == NET_ROLLBACK_WIFI) {
    String busyMsg = "{\"cmdId\":\"" + jsonEscape(cmdId) + "\",\"ok\":false,\"reason\":\"Dang xu ly doi WiFi\"}";
    mqttClient.publish(TOPIC_WIFI_RESULT, busyMsg.c_str(), false);
    return;
  }
  if (newSsid.length() == 0) {
    String errMsg = "{\"cmdId\":\"" + jsonEscape(cmdId) + "\",\"ok\":false,\"reason\":\"SSID trong\"}";
    mqttClient.publish(TOPIC_WIFI_RESULT, errMsg.c_str(), false);
    return;
  }
  if (newSsid == savedSsid && newPass == savedPass && WiFi.status() == WL_CONNECTED) {
    String okMsg = "{\"cmdId\":\"" + jsonEscape(cmdId) + "\",\"ok\":true,\"ssid\":\"" +
                   jsonEscape(newSsid) + "\",\"ip\":\"" + WiFi.localIP().toString() + "\"}";
    mqttClient.publish(TOPIC_WIFI_RESULT, okMsg.c_str(), false);
    return;
  }

  Serial.printf("[WIFI] Thu chuyen tu '%s' sang '%s' (cmdId=%s)\n",
                savedSsid.c_str(), newSsid.c_str(), cmdId.c_str());
  backupSsid = savedSsid;
  backupPass = savedPass;
  targetSsid = newSsid;
  targetPass = newPass;
  switchCmdId = cmdId;
  hasPendingWifiResult = false;

  disconnectMqtt();
  delay(100);
  WiFi.persistent(false);
  WiFi.disconnect(false);
  WiFi.mode(WIFI_STA);
  WiFi.begin(targetSsid.c_str(), targetPass.c_str());

  switchPhase = 0;
  switchPhaseStart = millis();
  netState = NET_SWITCHING_WIFI;
}

// --- NHẬN LỆNH MQTT ---
void mqttCallback(char* topic, byte* payload, unsigned int length) {
  String msg = "";
  msg.reserve(length + 1);
  for (unsigned int i = 0; i < length; i++) {
    msg += (char)payload[i];
  }
  msg.trim();

  String t = String(topic);
  Serial.printf("[MQTT <- %s] %u bytes\n", topic, length);

  if (t == TOPIC_LED_SET) {
    String cmdId = "manual";
    String stateStr = msg;
    if (msg.startsWith("{")) {
      String id = extractJsonValue(msg, "cmdId");
      if (id.length() > 0) cmdId = id;
      stateStr = extractJsonValue(msg, "state");
    }
    if (stateStr == "1" || stateStr == "0") {
      guiChuoiI2C("L," + cmdId + "," + stateStr);
    }
  } else if (t == TOPIC_DOOR_SET) {
    String cmdId = "manual";
    String stateStr = msg;
    if (msg.startsWith("{")) {
      String id = extractJsonValue(msg, "cmdId");
      if (id.length() > 0) cmdId = id;
      stateStr = extractJsonValue(msg, "state");
    }
    if (stateStr == "1" || stateStr == "0") {
      guiChuoiI2C("D," + cmdId + "," + stateStr);
    }
  } else if (t == TOPIC_WIFI_SET) {
    if (msg == "RESET") {
      mqttClient.publish(TOPIC_WIFI_RESULT, "{\"cmdId\":\"reset\",\"ok\":true}", false);
      delay(150);
      clearWifiAndRestart();
    } else if (msg.startsWith("{")) {
      String cmdId = extractJsonValue(msg, "cmdId");
      if (cmdId.length() == 0) cmdId = "w1";
      String newSsid = extractJsonValue(msg, "ssid");
      String newPass = extractJsonValue(msg, "pass");
      startRemoteWifiSwitch(cmdId, newSsid, newPass);
    }
  } else if (t == TOPIC_CFG_MOTOR) {
    guiChuoiI2C("S:" + msg);
  } else if (t == TOPIC_CFG_LIGHT) {
    guiChuoiI2C("L:" + msg);
  } else if (t == TOPIC_CFG_SENSOR) {
    guiChuoiI2C("C:" + msg);
  }
}

// --- KIỂM TRA ĐỒNG BỘ GIỜ UTC CHO TLS ---
bool isTimeReady() {
#if USE_INSECURE_TLS
  return true;
#else
  return time(nullptr) > 1700000000UL;
#endif
}

// --- KẾT NỐI MQTT OVER TLS CÓ LWT (KEEPALIVE 15s -> ~22.5s) ---
bool tryConnectMqtt() {
  String clientId = "ESP32_" DEVICE_ID "_" + String((uint32_t)ESP.getEfuseMac(), HEX);
  Serial.print("[MQTT TLS] Dang ket noi... ");

  bool ok;
  if (strlen(MQTT_USER) > 0) {
    ok = mqttClient.connect(clientId.c_str(), MQTT_USER, MQTT_PASS,
                            TOPIC_STATUS, 1, true, "offline");
  } else {
    ok = mqttClient.connect(clientId.c_str(),
                            TOPIC_STATUS, 1, true, "offline");
  }

  if (ok) {
    Serial.println("Thanh cong!");
    mqttClient.publish(TOPIC_STATUS, "online", true);
    mqttClient.subscribe(TOPIC_LED_SET);
    mqttClient.subscribe(TOPIC_DOOR_SET);
    mqttClient.subscribe(TOPIC_WIFI_SET);
    mqttClient.subscribe(TOPIC_CFG_MOTOR);
    mqttClient.subscribe(TOPIC_CFG_LIGHT);
    mqttClient.subscribe(TOPIC_CFG_SENSOR);
    publishWifiInfo();

    // Đồng bộ lại trạng thái thực từ Arduino ngay sau khi boot / reconnect
    guiChuoiI2C("Q");

    if (hasPendingWifiResult) {
      mqttClient.publish(TOPIC_WIFI_RESULT, pendingWifiResult.c_str(), false);
      Serial.printf("[MQTT -> WIFI RESULT] %s\n", pendingWifiResult.c_str());
      hasPendingWifiResult = false;
      pendingWifiResult = "";
    }
    return true;
  }

  Serial.printf("Loi, ma = %d\n", mqttClient.state());
  return false;
}

void ensureOtaAndNtpStarted() {
  if (WiFi.status() != WL_CONNECTED) return;

  if (!otaStarted) {
    ArduinoOTA.setHostname("ESP32-CuaTuDong");
    ArduinoOTA.begin();
    otaStarted = true;
    Serial.printf("[OTA] San sang tai IP: %s\n", WiFi.localIP().toString().c_str());
  }

  if (!ntpStarted) {
    configTime(0, 0, "pool.ntp.org", "time.nist.gov");
    ntpStarted = true;
    Serial.println("[NTP] Dang dong bo thoi gian UTC cho TLS...");
  }
}

void setup() {
  Serial.begin(115200);
  Wire.begin(21, 22);
  pinMode(RESET_BTN_PIN, INPUT_PULLUP);

#if USE_INSECURE_TLS
  espClient.setInsecure();
  Serial.println("[TLS] CANH BAO: Dang chay che do bo qua kiem tra CA (USE_INSECURE_TLS=1)");
#else
  espClient.setCACert(EMQX_ROOT_CA);
  Serial.println("[TLS] Da nap chung chi CA (DigiCert Global Root G2)");
#endif

  mqttClient.setServer(MQTT_SERVER, MQTT_PORT);
  mqttClient.setKeepAlive(15);    // Broker báo offline sau ~22.5s (15 x 1.5)
  mqttClient.setBufferSize(512);  // Đủ chứa bản tin JSON
  mqttClient.setSocketTimeout(10); // Thoáng hơn cho bắt tay TLS qua Internet
  mqttClient.setCallback(mqttCallback);

  loadWifiFromNVS();
  if (savedSsid.length() == 0) {
    Serial.println("[BOOT] Chua co Wi-Fi da luu -> Mo AP cau hinh ngay!");
    startApPortal();
  } else {
    Serial.printf("[BOOT] Dang ket noi Wi-Fi da luu: %s\n", savedSsid.c_str());
    WiFi.persistent(false);
    WiFi.setAutoReconnect(false);
    WiFi.mode(WIFI_STA);
    WiFi.begin(savedSsid.c_str(), savedPass.c_str());
    wifiLostSince = millis();
    lastWifiRetry = millis();
    netState = NET_NORMAL;
  }
}

void loop() {
  unsigned long now = millis();

  // 1. Nút BOOT (GPIO 0) giữ > 3 giây -> xóa Wi-Fi, mở AP
  if (digitalRead(RESET_BTN_PIN) == LOW) {
    if (btnPressTime == 0) btnPressTime = now;
    if (now - btnPressTime > 3000UL) {
      clearWifiAndRestart();
    }
  } else {
    btnPressTime = 0;
  }

  // 2. Đọc I2C từ Arduino liên tục mỗi 200ms để bắt ACK ngay & cache dữ liệu
  if (now - lastI2cPoll >= I2C_POLL_MS) {
    lastI2cPoll = now;
    docI2CTuArduino();
  }

  // 3. Máy trạng thái mạng không chặn (non-blocking)
  switch (netState) {
    case NET_AP_PORTAL: {
      wm.process();
      if (WiFi.status() == WL_CONNECTED && WiFi.localIP() != IPAddress(0, 0, 0, 0)) {
        String newSsid = WiFi.SSID();
        String newPass = WiFi.psk();
        if (newSsid.length() > 0) {
          savedSsid = newSsid;
          savedPass = newPass;
          saveWifiToNVS(savedSsid, savedPass);
          Serial.printf("[AP] Da luu Wi-Fi moi: %s | IP: %s\n",
                        savedSsid.c_str(), WiFi.localIP().toString().c_str());
        }
        stopApAndReturnSta(false);
        wifiLostSince = 0;
      } else if (savedSsid.length() > 0 && now - apStartTime >= AP_PORTAL_TIMEOUT_MS) {
        Serial.println("[AP] Het 5 phut cho cau hinh -> Thu lai mang cu!");
        stopApAndReturnSta(true);
      } else if (!wm.getConfigPortalActive()) {
        // Người dùng thoát cổng khi chưa kết nối được.
        startApPortal();
      }
      break;
    }

    case NET_SWITCHING_WIFI: {
      if (switchPhase == 0) {
        if (WiFi.status() == WL_CONNECTED && WiFi.localIP() != IPAddress(0, 0, 0, 0)) {
          Serial.printf("[WIFI] Da vao mang moi '%s', IP: %s -> Kiem chung MQTT TLS...\n",
                        targetSsid.c_str(), WiFi.localIP().toString().c_str());
          ensureOtaAndNtpStarted();
          switchPhase = 1;
          switchPhaseStart = now;
          lastMqttAttempt = 0;
        } else if (now - switchPhaseStart >= SWITCH_WIFI_PHASE_MS) {
          startRollbackWifi("Khong ket noi duoc WiFi moi");
        }
      } else {
        if (isTimeReady() && (now - lastMqttAttempt >= 3000UL)) {
          lastMqttAttempt = now;
          if (tryConnectMqtt()) {
            savedSsid = targetSsid;
            savedPass = targetPass;
            saveWifiToNVS(savedSsid, savedPass);

            String okMsg = "{\"cmdId\":\"" + jsonEscape(switchCmdId) +
                           "\",\"ok\":true,\"ssid\":\"" + jsonEscape(savedSsid) +
                           "\",\"ip\":\"" + WiFi.localIP().toString() + "\"}";
            mqttClient.publish(TOPIC_WIFI_RESULT, okMsg.c_str(), false);
            Serial.printf("[MQTT -> WIFI RESULT] %s\n", okMsg.c_str());

            wifiLostSince = 0;
            netState = NET_NORMAL;
          }
        }
        if (netState == NET_SWITCHING_WIFI && (now - switchPhaseStart >= SWITCH_MQTT_PHASE_MS)) {
          startRollbackWifi("Mang moi khong ket noi duoc MQTT Broker");
        }
      }
      break;
    }

    case NET_ROLLBACK_WIFI: {
      if (WiFi.status() == WL_CONNECTED && WiFi.localIP() != IPAddress(0, 0, 0, 0)) {
        if (isTimeReady() && !mqttClient.connected() && (now - lastMqttAttempt >= 3000UL)) {
          lastMqttAttempt = now;
          if (tryConnectMqtt()) {
            wifiLostSince = 0;
            netState = NET_NORMAL;
          }
        }
      } else if (now - lastWifiRetry >= 10000UL) {
        lastWifiRetry = now;
        if (backupSsid.length() > 0) {
          WiFi.begin(backupSsid.c_str(), backupPass.c_str());
        }
      }
      if (netState == NET_ROLLBACK_WIFI && (now - rollbackStartTime >= ROLLBACK_TIMEOUT_MS)) {
        Serial.println("[WIFI] Quay ve mang cu qua han -> Chuyen ve che do tu thu lai");
        wifiLostSince = now;
        netState = NET_NORMAL;
      }
      break;
    }

    case NET_NORMAL: {
      if (WiFi.status() == WL_CONNECTED) {
        wifiLostSince = 0;
        ensureOtaAndNtpStarted();
        ArduinoOTA.handle();

        if (!isTimeReady()) {
          if (now - lastNtpLog >= 3000UL) {
            lastNtpLog = now;
            Serial.println("[NTP] Dang cho dong bo gio UTC de xac thuc TLS...");
          }
        } else if (!mqttClient.connected()) {
          if (now - lastMqttAttempt >= MQTT_RETRY_MS) {
            lastMqttAttempt = now;
            tryConnectMqtt();
          }
        } else {
          mqttClient.loop();

          if (now - lastSensorPub >= SENSOR_PUBLISH_MS) {
            lastSensorPub = now;
            publishSensorJson();
          }
          if (now - lastWifiInfoPub >= WIFI_INFO_MS) {
            lastWifiInfoPub = now;
            publishWifiInfo();
          }
        }
      } else {
        if (wifiLostSince == 0) {
          wifiLostSince = now;
          Serial.println("[WIFI] Mat ket noi! Dem nguoc 60 giay truoc khi mo AP...");
        }
        if (now - lastWifiRetry >= WIFI_RETRY_MS) {
          lastWifiRetry = now;
          if (savedSsid.length() > 0) {
            Serial.printf("[WIFI] Thu ket noi lai: %s\n", savedSsid.c_str());
            WiFi.begin(savedSsid.c_str(), savedPass.c_str());
          }
        }
        if (now - wifiLostSince >= WIFI_LOST_TO_AP_MS) {
          startApPortal();
        }
      }
      break;
    }
  }
}